// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_protected.h"

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>

#include <optional>
#include <utility>

#include "base/command_line.h"
#include "base/containers/span.h"
#include "base/files/file_path.h"
#include "base/functional/bind.h"
#include "base/hash/sha1.h"
#include "base/json/json_reader.h"
#include "base/memory/raw_ptr.h"
#include "base/memory/ref_counted.h"
#include "base/memory/weak_ptr.h"
#include "base/strings/sys_string_conversions.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "net/base/apple/url_conversions.h"

namespace aer {
class ProtectedMac;
}

// Hears what the engine's view has to say and passes it on. The view keeps it
// only weakly, and it must not speak to a page that is gone.
@interface AerProtectedWatcher
    : NSObject <WKNavigationDelegate, WKUIDelegate, WKScriptMessageHandler>
- (instancetype)initWithOwner:(aer::ProtectedMac*)owner;
- (void)forget;
@end

// The engine's view, with its own menu cut down to what has a place in Aer.
@interface AerProtectedView : WKWebView
@end

namespace aer {

namespace {

// With this on the command line nothing a protected tab is signed in to is
// kept past the run. The tests use it, which would otherwise each leave a
// store of their own in the person's Library.
constexpr char kForgets[] = "aer-protected-forgets";
// And with this no tab is handed over at all. The tests use made-up pages
// under the names of real sites, which this engine would go and fetch.
constexpr char kOff[] = "aer-protected-off";

// What a change of is told to the shell.
NSArray<NSString*>* Watched() {
  return @[ @"URL", @"title", @"loading", @"canGoBack", @"canGoForward" ];
}

// The engine knows whether sound is coming from the page, and can silence it,
// but says so only by these names of its own. By the last it stops looking
// whether its window can be seen.
NSString* const kSounding = @"_isPlayingAudio";
NSString* const kSetMuted = @"_setPageMuted:";
NSString* const kSetLooks = @"_setWindowOcclusionDetectionEnabled:";
// And by this it leaves its ground undrawn, so that the shell's own shows
// until the page has something to show, and not a white sheet.
NSString* const kSetDraws = @"_setDrawsBackground:";
// And by this, said of its settings, a video may be sent out of its page into
// the small window the system keeps for that.
NSString* const kSetFloats = @"_setAllowsPictureInPictureMediaPlayback:";

// Two things Chromium is told on the command line, when it is tried out with
// windows nobody sees, hold for this engine too: no sound, and a window that
// lies behind others still counts as seen.
constexpr char kSilent[] = "mute-audio";
constexpr char kSeenBehind[] = "disable-backgrounding-occluded-windows";

// What Safari calls itself after the engine's own name. The engine is
// Safari's, and a service that holds protected video hands it to Safari.
NSString* SafariName() {
  NSString* version =
      [NSBundle bundleWithPath:@"/Applications/Safari.app"]
          .infoDictionary[@"CFBundleShortVersionString"];
  if (!version.length) {
    // Since the two share their number.
    const NSOperatingSystemVersion system =
        NSProcessInfo.processInfo.operatingSystemVersion;
    version = system.majorVersion >= 26
                  ? [NSString stringWithFormat:@"%ld.%ld",
                                               static_cast<long>(
                                                   system.majorVersion),
                                               static_cast<long>(
                                                   system.minorVersion)]
                  : @"18.6";
  }
  return [NSString stringWithFormat:@"Version/%@ Safari/605.1.15", version];
}

// Where what is signed in to is kept: a store for each profile, and within it
// for each space that keeps its own logins.
WKWebsiteDataStore* StoreFor(const base::FilePath& folder,
                             const std::string& space) {
  if (base::CommandLine::ForCurrentProcess()->HasSwitch(kForgets)) {
    return [WKWebsiteDataStore nonPersistentDataStore];
  }
  if (@available(macOS 14.0, *)) {
    // The system names a store by sixteen bytes; these are made of the
    // folder and the space, so they are the same at every run.
    const std::string name = "aer protected\n" + folder.value() + "\n" + space;
    base::SHA1Digest made = base::SHA1Hash(base::as_byte_span(name));
    made[6] = (made[6] & 0x0f) | 0x50;
    made[8] = (made[8] & 0x3f) | 0x80;
    return [WKWebsiteDataStore
        dataStoreForIdentifier:[[NSUUID alloc] initWithUUIDBytes:made.data()]];
  }
  return [WKWebsiteDataStore defaultDataStore];
}

std::string TextOf(NSString* text) {
  return text ? base::SysNSStringToUTF8(text) : std::string();
}

// Where Aer's own program runs in a page, out of the page's sight, and the
// name it posts under.
WKContentWorld* Apart() {
  return [WKContentWorld worldWithName:@"aer"];
}
NSString* const kPosts = @"aer";

WKUserScript* ProgramOf(const std::string& program) {
  return [[WKUserScript alloc]
        initWithSource:base::SysUTF8ToNSString(program)
         injectionTime:WKUserScriptInjectionTimeAtDocumentEnd
      forMainFrameOnly:NO
        inContentWorld:Apart()];
}

// A callback either of two may run, whichever comes first.
template <typename What>
using Shared = scoped_refptr<base::RefCountedData<base::OnceCallback<What>>>;

}  // namespace

class ProtectedMac : public Protected {
 public:
  // What a page of its own is set up with: where it keeps what is signed in
  // to, and the name it goes by.
  static WKWebViewConfiguration* Setup(const base::FilePath& store,
                                       const std::string& space) {
    WKWebViewConfiguration* const setup = [[WKWebViewConfiguration alloc] init];
    setup.websiteDataStore = StoreFor(store, space);
    setup.applicationNameForUserAgent = SafariName();
    setup.preferences.elementFullscreenEnabled = YES;
    const SEL floats = NSSelectorFromString(kSetFloats);
    if ([setup.preferences respondsToSelector:floats]) {
      using Takes = void (*)(id, SEL, BOOL);
      reinterpret_cast<Takes>([setup.preferences methodForSelector:floats])(
          setup.preferences, floats, YES);
    }
    setup.allowsAirPlayForMediaPlayback = YES;
    return setup;
  }

  // `setup` is the above, or what the engine hands over for a window that a
  // page of this kind has asked for: the same in all that matters, and tied
  // to that page. Each page has its own place for Aer's program and its own
  // ear for what the program posts.
  ProtectedMac(WKWebViewConfiguration* setup, const std::string& program)
      : program_(program) {
    setup.userContentController = [[WKUserContentController alloc] init];
    if (!program.empty()) {
      [setup.userContentController addUserScript:ProgramOf(program)];
    }
    view_ = [[AerProtectedView alloc] initWithFrame:NSMakeRect(0, 0, 800, 600)
                                      configuration:setup];
    const SEL draws = NSSelectorFromString(kSetDraws);
    if ([view_ respondsToSelector:draws]) {
      using Takes = void (*)(id, SEL, BOOL);
      reinterpret_cast<Takes>([view_ methodForSelector:draws])(view_, draws,
                                                               NO);
    }
    view_.allowsBackForwardNavigationGestures = YES;
    view_.allowsMagnification = YES;
    view_.wantsLayer = YES;
    view_.layer.masksToBounds = YES;
    watcher_ = [[AerProtectedWatcher alloc] initWithOwner:this];
    [view_.configuration.userContentController
        addScriptMessageHandler:watcher_
                   contentWorld:Apart()
                           name:kPosts];
    view_.navigationDelegate = watcher_;
    view_.UIDelegate = watcher_;
    for (NSString* key in Watched()) {
      [view_ addObserver:watcher_ forKeyPath:key options:0 context:nullptr];
    }
    const base::CommandLine* const told =
        base::CommandLine::ForCurrentProcess();
    silent_ = told->HasSwitch(kSilent);
    Silence();
    const SEL looks = NSSelectorFromString(kSetLooks);
    if (told->HasSwitch(kSeenBehind) && [view_ respondsToSelector:looks]) {
      using Takes = void (*)(id, SEL, BOOL);
      reinterpret_cast<Takes>([view_ methodForSelector:looks])(view_, looks,
                                                               NO);
    }
    sounding_ = [view_ respondsToSelector:NSSelectorFromString(kSounding)];
    if (sounding_) {
      [view_ addObserver:watcher_
              forKeyPath:kSounding
                 options:0
                 context:nullptr];
    }
  }

  ~ProtectedMac() override {
    [watcher_ forget];
    for (NSString* key in Watched()) {
      [view_ removeObserver:watcher_ forKeyPath:key];
    }
    if (sounding_) {
      [view_ removeObserver:watcher_ forKeyPath:kSounding];
    }
    [view_.configuration.userContentController
        removeScriptMessageHandlerForName:kPosts
                             contentWorld:Apart()];
    view_.navigationDelegate = nil;
    view_.UIDelegate = nil;
    [view_ stopLoading];
    [view_ removeFromSuperview];
  }

  // From the watcher.
  void Changed() {
    if (changed_) {
      changed_.Run();
    }
  }
  // A link followed into a window of its own: a tab that owes this page
  // nothing.
  void Followed(const GURL& url) {
    if (opened_) {
      opened_.Run(url, nullptr);
    }
  }
  // A window the page's own program asked for. The engine wants its view at
  // once, made of what it hands over; the tab for it is the browser's to make.
  WKWebView* AskedFor(WKWebViewConfiguration* setup, const GURL& url) {
    if (!opened_) {
      return nil;
    }
    auto page = std::make_unique<ProtectedMac>(setup, program_);
    WKWebView* const view = page->view_;
    return opened_.Run(url, std::move(page)) ? view : nil;
  }
  void Closed() {
    if (closed_) {
      closed_.Run();
    }
  }
  void Posted(base::Value what, WKFrameInfo* from) {
    posted_from_ = from;
    if (said_) {
      said_.Run(std::move(what));
    }
  }
  void Failed(NSError* error) {
    // A page that was left for another one before it came is no failure, and
    // neither is one that turned out to be a file to keep.
    if (([error.domain isEqualToString:NSURLErrorDomain] &&
         error.code == NSURLErrorCancelled) ||
        [error.domain isEqualToString:@"WebKitErrorDomain"]) {
      return;
    }
    NSURL* const at = error.userInfo[NSURLErrorFailingURLErrorKey];
    NSString* const why = [[error.localizedDescription
        stringByReplacingOccurrencesOfString:@"&"
                                  withString:@"&amp;"]
        stringByReplacingOccurrencesOfString:@"<"
                                  withString:@"&lt;"];
    NSString* const page = [NSString
        stringWithFormat:
            @"<!doctype html><meta charset=utf-8><meta name=color-scheme "
            @"content='light dark'><title>This page did not open</title>"
            @"<style>body{font:15px -apple-system,sans-serif;margin:18vh auto "
            @"0;max-width:30em;padding:0 2em;line-height:1.5}h1{font-size:22px;"
            @"font-weight:600;margin:0 0 .4em}p{margin:0;opacity:.7}</style>"
            @"<h1>This page did not open</h1><p>%@</p>",
            why];
    [view_ loadHTMLString:page baseURL:at];
  }

  // Protected:
  void Tell(base::RepeatingClosure changed,
            Protected::Opened opened,
            base::RepeatingClosure closed,
            base::RepeatingCallback<void(base::Value)> said) override {
    changed_ = std::move(changed);
    opened_ = std::move(opened);
    closed_ = std::move(closed);
    said_ = std::move(said);
  }

  void Install(const std::string& program) override {
    WKUserContentController* const pages =
        view_.configuration.userContentController;
    [pages removeAllUserScripts];
    program_ = program;
    if (program.empty()) {
      return;
    }
    [pages addUserScript:ProgramOf(program)];
    [view_ evaluateJavaScript:base::SysUTF8ToNSString(program)
                      inFrame:nil
               inContentWorld:Apart()
            completionHandler:nil];
  }

  void Load(const GURL& url) override {
    [view_ loadRequest:[NSURLRequest requestWithURL:net::NSURLWithGURL(url)]];
  }

  void Command(const std::string& command) override {
    if (command == "back") {
      [view_ goBack];
    } else if (command == "forward") {
      [view_ goForward];
    } else if (command == "reload") {
      [view_ reload];
    } else if (command == "stop") {
      [view_ stopLoading];
    } else if (command == "toggle-mute") {
      if ([view_ respondsToSelector:NSSelectorFromString(kSetMuted)]) {
        muted_ = !muted_;
        Silence();
        Changed();
      }
    } else if (command == "copy") {
      [NSApp sendAction:@selector(copy:) to:view_ from:nil];
    } else if (command == "cut") {
      [NSApp sendAction:@selector(cut:) to:view_ from:nil];
    } else if (command == "paste") {
      [NSApp sendAction:@selector(paste:) to:view_ from:nil];
    } else if (command == "select-all") {
      [NSApp sendAction:@selector(selectAll:) to:view_ from:nil];
    }
  }

  Seen See() override {
    Seen seen;
    seen.url = view_.URL ? net::GURLWithNSURL(view_.URL) : GURL();
    seen.title = TextOf(view_.title);
    seen.loading = view_.loading;
    seen.can_go_back = view_.canGoBack;
    seen.can_go_forward = view_.canGoForward;
    seen.audible =
        sounding_ && [[view_ valueForKey:kSounding] boolValue] && !muted_;
    seen.muted = muted_;
    return seen;
  }

  base::Value History() override {
    WKBackForwardList* const list = view_.backForwardList;
    base::ListValue entries;
    int index = -1;
    for (WKBackForwardListItem* item in Pages(list)) {
      if (item == list.currentItem) {
        index = static_cast<int>(entries.size());
      }
      base::DictValue entry;
      const std::string address = TextOf(item.URL.absoluteString);
      const std::string title = TextOf(item.title);
      entry.Set("url", address);
      entry.Set("title", title.empty() ? address : title);
      entries.Append(std::move(entry));
    }
    base::DictValue history;
    history.Set("entries", std::move(entries));
    history.Set("index", index);
    return base::Value(std::move(history));
  }

  void GoToIndex(int index) override {
    NSArray<WKBackForwardListItem*>* const pages = Pages(view_.backForwardList);
    if (index >= 0 && index < static_cast<int>(pages.count)) {
      [view_ goToBackForwardListItem:pages[index]];
    }
  }

  gfx::NativeView View() override { return gfx::NativeView(view_); }

  void SetRadius(int radius) override { view_.layer.cornerRadius = radius; }

  void SetZoom(double factor) override {
    if (factor > 0 && view_.pageZoom != factor) {
      view_.pageZoom = factor;
    }
  }

  void SetLook(const std::string& look) override {
    view_.appearance =
        look == "light"
            ? [NSAppearance appearanceNamed:NSAppearanceNameAqua]
            : look == "dark"
                  ? [NSAppearance appearanceNamed:NSAppearanceNameDarkAqua]
                  : nil;
  }

  void Find(const std::string& words,
            bool forward,
            base::OnceCallback<void(int)> done) override {
    const Shared<void(int)> once =
        base::MakeRefCounted<base::RefCountedData<base::OnceCallback<void(int)>>>(
            std::move(done));
    WKFindConfiguration* const how = [[WKFindConfiguration alloc] init];
    how.backwards = !forward;
    how.caseSensitive = NO;
    how.wraps = YES;
    NSString* const sought = base::SysUTF8ToNSString(words);
    WKWebView* const view = view_;
    [view_ findString:sought
        withConfiguration:how
        completionHandler:^(WKFindResult* result) {
          if (!once->data) {
            return;
          }
          if (!result.matchFound) {
            std::move(once->data).Run(0);
            return;
          }
          // The engine says that they are there, not how often: that is
          // counted in the page's own words.
          [view callAsyncJavaScript:
                    @"const all = (document.body?.innerText ?? '')"
                    @".toLowerCase(), one = sought.toLowerCase(); let n = 0, "
                    @"at = 0; while (one && (at = all.indexOf(one, at)) >= "
                    @"0) { n++; at += one.length; } return n;"
                          arguments:@{@"sought" : sought}
                            inFrame:nil
                     inContentWorld:Apart()
                  completionHandler:^(id counted, NSError* error) {
                    if (once->data) {
                      const int often =
                          [counted isKindOfClass:[NSNumber class]]
                              ? [counted intValue]
                              : 0;
                      std::move(once->data).Run(often > 0 ? often : 1);
                    }
                  }];
        }];
  }

  void StopFinding(bool clear) override {
    if (clear) {
      [view_ evaluateJavaScript:@"getSelection().removeAllRanges()"
              completionHandler:nil];
    }
  }

  void Focus() override { [view_.window makeFirstResponder:view_]; }

  void Picture(base::OnceCallback<void(std::string)> done) override {
    const Shared<void(std::string)> once =
        base::MakeRefCounted<base::RefCountedData<
            base::OnceCallback<void(std::string)>>>(std::move(done));
    // The engine may take its time over a page it is not drawing; the shell
    // is not kept waiting for it.
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(
                       [](Shared<void(std::string)> late) {
                         if (late->data) {
                           std::move(late->data).Run(std::string());
                         }
                       },
                       once),
        base::Milliseconds(500));
    [view_ takeSnapshotWithConfiguration:nil
                       completionHandler:^(NSImage* image, NSError* error) {
                         if (!once->data) {
                           return;
                         }
                         std::string data;
                         CGImageRef const drawn =
                             [image CGImageForProposedRect:nullptr
                                                   context:nil
                                                     hints:nil];
                         if (drawn) {
                           NSData* const jpeg = [[[NSBitmapImageRep alloc]
                               initWithCGImage:drawn]
                               representationUsingType:
                                   NSBitmapImageFileTypeJPEG
                                            properties:@{
                                              NSImageCompressionFactor : @0.92
                                            }];
                           if (jpeg.length) {
                             data = "data:image/jpeg;base64," +
                                    TextOf([jpeg
                                        base64EncodedStringWithOptions:0]);
                           }
                         }
                         std::move(once->data).Run(std::move(data));
                       }];
  }

  void Run(const std::string& script,
           bool apart,
           base::OnceCallback<void(base::Value)> done) override {
    RunIn(nil, script, apart, std::move(done));
  }

  void RunWherePosted(const std::string& script,
                      bool apart,
                      base::OnceCallback<void(base::Value)> done) override {
    RunIn(posted_from_, script, apart, std::move(done));
  }

 private:
  void RunIn(WKFrameInfo* frame,
             const std::string& script,
             bool apart,
             base::OnceCallback<void(base::Value)> done) {
    const Shared<void(base::Value)> once =
        base::MakeRefCounted<
            base::RefCountedData<base::OnceCallback<void(base::Value)>>>(
            std::move(done));
    NSString* const body = [NSString
        stringWithFormat:@"const out = await (async () => { %@\n})(); return "
                         @"JSON.stringify(out === undefined ? null : out);",
                         base::SysUTF8ToNSString(script)];
    [view_ callAsyncJavaScript:body
                     arguments:nil
                       inFrame:frame
                inContentWorld:apart ? Apart() : WKContentWorld.pageWorld
             completionHandler:^(id result, NSError* error) {
               base::Value value;
               if ([result isKindOfClass:[NSString class]]) {
                 std::optional<base::Value> read = base::JSONReader::Read(
                     TextOf(result), base::JSON_PARSE_RFC);
                 if (read) {
                   value = std::move(*read);
                 }
               }
               if (once->data) {
                 std::move(once->data).Run(std::move(value));
               }
             }];
  }

  // Tells the engine whether the page is to be heard.
  void Silence() {
    const SEL set = NSSelectorFromString(kSetMuted);
    if ([view_ respondsToSelector:set]) {
      using Takes = void (*)(id, SEL, NSUInteger);
      reinterpret_cast<Takes>([view_ methodForSelector:set])(
          view_, set, muted_ || silent_ ? 1 : 0);
    }
  }

  // All the pages of the list in their order, the one in front among them.
  static NSArray<WKBackForwardListItem*>* Pages(WKBackForwardList* list) {
    NSMutableArray<WKBackForwardListItem*>* const pages =
        [NSMutableArray arrayWithArray:list.backList];
    if (list.currentItem) {
      [pages addObject:list.currentItem];
    }
    [pages addObjectsFromArray:list.forwardList];
    return pages;
  }

  WKWebView* __strong view_;
  AerProtectedWatcher* __strong watcher_;
  bool sounding_ = false;
  // Silenced by the person, and by the command line.
  bool muted_ = false;
  bool silent_ = false;
  // The frame Aer's program last posted from.
  WKFrameInfo* __strong posted_from_;
  // Aer's program for the pages, which a window opened from here gets too.
  std::string program_;
  base::RepeatingClosure changed_;
  Protected::Opened opened_;
  base::RepeatingClosure closed_;
  base::RepeatingCallback<void(base::Value)> said_;
};

bool Protected::Possible() {
  return !base::CommandLine::ForCurrentProcess()->HasSwitch(kOff);
}

std::unique_ptr<Protected> Protected::Make(const base::FilePath& store,
                                           const std::string& space,
                                           const std::string& program) {
  return std::make_unique<ProtectedMac>(ProtectedMac::Setup(store, space),
                                        program);
}

}  // namespace aer

@implementation AerProtectedView

// Out of the menu the engine opens under the pointer go the things Aer has no
// place for yet: keeping a file, which nothing here would show, and what
// leads out of Aer to another browser.
- (void)willOpenMenu:(NSMenu*)menu withEvent:(NSEvent*)event {
  NSSet<NSString*>* const out = [NSSet setWithArray:@[
    @"WKMenuItemIdentifierDownloadLinkedFile",
    @"WKMenuItemIdentifierDownloadImage", @"WKMenuItemIdentifierDownloadMedia",
    @"WKMenuItemIdentifierSearchWeb",
    @"WKMenuItemIdentifierAddHighlightToCurrentQuickNote",
    @"WKMenuItemIdentifierAddHighlightToNewQuickNote"
  ]];
  for (NSMenuItem* item in [menu.itemArray copy]) {
    if (item.identifier && [out containsObject:item.identifier]) {
      [menu removeItem:item];
    }
  }
  // No line is left at either end, and no two together.
  for (NSMenuItem* item in [menu.itemArray copy]) {
    const NSInteger at = [menu indexOfItem:item];
    if (item.separatorItem &&
        (at == 0 || at == menu.numberOfItems - 1 ||
         [menu itemAtIndex:at - 1].separatorItem)) {
      [menu removeItem:item];
    }
  }
  [super willOpenMenu:menu withEvent:event];
}

@end

@implementation AerProtectedWatcher {
  raw_ptr<aer::ProtectedMac> _owner;
}

- (instancetype)initWithOwner:(aer::ProtectedMac*)owner {
  if ((self = [super init])) {
    _owner = owner;
  }
  return self;
}

- (void)forget {
  _owner = nullptr;
}

- (void)observeValueForKeyPath:(NSString*)keyPath
                      ofObject:(id)object
                        change:(NSDictionary*)change
                       context:(void*)context {
  if (_owner) {
    _owner->Changed();
  }
}

- (void)webView:(WKWebView*)webView
    didFailProvisionalNavigation:(WKNavigation*)navigation
                       withError:(NSError*)error {
  if (_owner) {
    _owner->Failed(error);
  }
}

// Aer's program in the page has something to say. It says it as JSON text.
- (void)userContentController:(WKUserContentController*)controller
      didReceiveScriptMessage:(WKScriptMessage*)message {
  if (!_owner || ![message.body isKindOfClass:[NSString class]]) {
    return;
  }
  std::optional<base::Value> said = base::JSONReader::Read(
      base::SysNSStringToUTF8(message.body), base::JSON_PARSE_RFC);
  if (said) {
    _owner->Posted(std::move(*said), message.frameInfo);
  }
}

// The page's own process died; it is started again where it was.
- (void)webViewWebContentProcessDidTerminate:(WKWebView*)webView {
  [webView reload];
}

// A page that asks for a window of its own gets a tab, which is Aer's to make.
// A link followed there is a tab like any other, whose site says which engine
// draws it. A window the page's program opens, as for signing in, is drawn by
// this engine and stays tied to the page, or the two could not speak.
- (WKWebView*)webView:(WKWebView*)webView
    createWebViewWithConfiguration:(WKWebViewConfiguration*)configuration
               forNavigationAction:(WKNavigationAction*)action
                    windowFeatures:(WKWindowFeatures*)features {
  if (!_owner) {
    return nil;
  }
  const GURL url =
      action.request.URL ? net::GURLWithNSURL(action.request.URL) : GURL();
  if (action.navigationType == WKNavigationTypeLinkActivated &&
      url.SchemeIsHTTPOrHTTPS()) {
    _owner->Followed(url);
    return nil;
  }
  return _owner->AskedFor(configuration, url);
}

// A window the page opened has closed itself.
- (void)webViewDidClose:(WKWebView*)webView {
  if (_owner) {
    _owner->Closed();
  }
}

- (void)webView:(WKWebView*)webView
    runJavaScriptAlertPanelWithMessage:(NSString*)message
                      initiatedByFrame:(WKFrameInfo*)frame
                     completionHandler:(void (^)(void))completionHandler {
  NSAlert* const alert = [[NSAlert alloc] init];
  alert.messageText = frame.request.URL.host ?: @"";
  alert.informativeText = message;
  if (!webView.window) {
    completionHandler();
    return;
  }
  [alert beginSheetModalForWindow:webView.window
                completionHandler:^(NSModalResponse response) {
                  completionHandler();
                }];
}

- (void)webView:(WKWebView*)webView
    runJavaScriptConfirmPanelWithMessage:(NSString*)message
                        initiatedByFrame:(WKFrameInfo*)frame
                       completionHandler:(void (^)(BOOL))completionHandler {
  NSAlert* const alert = [[NSAlert alloc] init];
  alert.messageText = frame.request.URL.host ?: @"";
  alert.informativeText = message;
  [alert addButtonWithTitle:@"OK"];
  [alert addButtonWithTitle:@"Cancel"];
  if (!webView.window) {
    completionHandler(NO);
    return;
  }
  [alert beginSheetModalForWindow:webView.window
                completionHandler:^(NSModalResponse response) {
                  completionHandler(response == NSAlertFirstButtonReturn);
                }];
}

- (void)webView:(WKWebView*)webView
    runOpenPanelWithParameters:(WKOpenPanelParameters*)parameters
              initiatedByFrame:(WKFrameInfo*)frame
             completionHandler:
                 (void (^)(NSArray<NSURL*>*))completionHandler {
  NSOpenPanel* const panel = [NSOpenPanel openPanel];
  panel.allowsMultipleSelection = parameters.allowsMultipleSelection;
  panel.canChooseDirectories = parameters.allowsDirectories;
  if (!webView.window) {
    completionHandler(nil);
    return;
  }
  [panel beginSheetModalForWindow:webView.window
                completionHandler:^(NSModalResponse response) {
                  completionHandler(response == NSModalResponseOK ? panel.URLs
                                                                  : nil);
                }];
}

@end
