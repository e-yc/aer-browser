// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_protected.h"

#import <Cocoa/Cocoa.h>
#import <WebKit/WebKit.h>
#import <objc/runtime.h>

#include <dlfcn.h>

#include <algorithm>
#include <cmath>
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
// A key that was made here for the page has come back from it unused.
- (void)unused:(NSEvent*)key;
@end

// The engine's view, with its own menu cut down to what has a place in Aer.
// It says when it has been put into a window or taken out of one.
@interface AerProtectedView : WKWebView
@property(nonatomic, copy) void (^moved)(void);
@end

// A window nobody sees, for a page that something other than a person is at
// work in while the browser's window shows another. To the engine it is a
// window in front, so its page draws, runs and is written in as it would be
// there. To the person and to the system it is nothing: it has no colour at
// all, lies under the desktop's picture, takes no press and is in no list of
// windows, and it never has the keyboard.
@interface AerProtectedRoom : NSWindow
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

// A still picture packed small, for the shell to show in the page's place.
std::string Packed(NSImage* image) {
  CGImageRef const drawn = [image CGImageForProposedRect:nullptr
                                                 context:nil
                                                   hints:nil];
  if (!drawn) {
    return std::string();
  }
  NSData* const jpeg =
      [[[NSBitmapImageRep alloc] initWithCGImage:drawn]
          representationUsingType:NSBitmapImageFileTypeJPEG
                       properties:@{NSImageCompressionFactor : @0.92}];
  return jpeg.length ? "data:image/jpeg;base64," +
                           TextOf([jpeg base64EncodedStringWithOptions:0])
                     : std::string();
}

// The same picture with one point of it for each point of the page, and
// nothing lost in the packing: what is seen at a place in it is what a press
// at that place meets. The ground a page stands on when it names none is the
// engine's to draw, and is left undrawn here, so it is drawn for the
// picture: white, or dark for a page that says it is made for the dark.
std::string Exactly(NSImage* image, WKWebView* view, bool dark) {
  const double zoom = view.pageZoom > 0 ? view.pageZoom : 1;
  // As the page itself counts them: a part of a point at the edge is none.
  const NSInteger wide = std::floor(view.bounds.size.width / zoom);
  const NSInteger high = std::floor(view.bounds.size.height / zoom);
  if (!image || wide <= 0 || high <= 0) {
    return std::string();
  }
  NSBitmapImageRep* const drawn =
      [[NSBitmapImageRep alloc] initWithBitmapDataPlanes:nullptr
                                              pixelsWide:wide
                                              pixelsHigh:high
                                           bitsPerSample:8
                                         samplesPerPixel:4
                                                hasAlpha:YES
                                                isPlanar:NO
                                          colorSpaceName:NSDeviceRGBColorSpace
                                             bytesPerRow:0
                                            bitsPerPixel:0];
  drawn.size = NSMakeSize(wide, high);
  NSGraphicsContext* const on =
      [NSGraphicsContext graphicsContextWithBitmapImageRep:drawn];
  if (!on) {
    return std::string();
  }
  [NSGraphicsContext saveGraphicsState];
  NSGraphicsContext.currentContext = on;
  on.imageInterpolation = NSImageInterpolationHigh;
  [(dark ? [NSColor colorWithSRGBRed:30 / 255.0
                               green:30 / 255.0
                                blue:30 / 255.0
                               alpha:1]
         : NSColor.whiteColor) setFill];
  NSRectFill(NSMakeRect(0, 0, wide, high));
  [image drawInRect:NSMakeRect(0, 0, wide, high)
           fromRect:NSZeroRect
          operation:NSCompositingOperationSourceOver
           fraction:1];
  [NSGraphicsContext restoreGraphicsState];
  NSData* const png = [drawn representationUsingType:NSBitmapImageFileTypePNG
                                          properties:@{}];
  return png.length ? "data:image/png;base64," +
                          TextOf([png base64EncodedStringWithOptions:0])
                    : std::string();
}

// Whether a page is made for the dark and shown in it: asked of the page,
// as the body of a function.
constexpr char kMadeForDark[] =
    "const named = (document.querySelector('meta[name=\"color-scheme\" i]')"
    "?.content || '') + ' ' + (getComputedStyle(document.documentElement)"
    ".colorScheme || ''); return /\\bdark\\b/.test(named) && "
    "(!/\\blight\\b/.test(named) || "
    "matchMedia('(prefers-color-scheme: dark)').matches);";

// The pointer's button, or its coming to a place, as the system would tell a
// window of it.
NSEvent* MouseAt(NSEventType type, NSWindow* in, NSPoint at, NSInteger clicks) {
  static NSInteger number = 0;
  return [NSEvent mouseEventWithType:type
                            location:at
                       modifierFlags:0
                           timestamp:NSProcessInfo.processInfo.systemUptime
                        windowNumber:in.windowNumber
                             context:nil
                         eventNumber:++number
                          clickCount:clicks
                            pressure:type == NSEventTypeLeftMouseDown ? 1 : 0];
}

// Kept with every key that is made here: the watcher of the page it is for.
const char kMadeFor = 0;

// The engine sends a key that its page did not take on to the whole program,
// as a key the person pressed would be. One that was made here must not get
// there: it would act on whatever the person has in front, close their tab
// at Command+W or be typed into their field. It stops here, and the page it
// was for is told that it went unused.
void GuardKeys() {
  static id guard = [NSEvent
      addLocalMonitorForEventsMatchingMask:NSEventMaskKeyDown | NSEventMaskKeyUp
                                   handler:^NSEvent*(NSEvent* key) {
                                     AerProtectedWatcher* const whose =
                                         objc_getAssociatedObject(key,
                                                                  &kMadeFor);
                                     if (!whose) {
                                       return key;
                                     }
                                     [whose unused:key];
                                     return nil;
                                   }];
  (void)guard;
}

// What a page is given at its start, in its own sight, while something other
// than a person is at the wheel; and the same taken back.
NSString* Wheel(bool driven) {
  return [NSString
      stringWithFormat:@"Object.defineProperty(Navigator.prototype, "
                       @"'webdriver', { get: () => %@, configurable: true, "
                       @"enumerable: true });",
                       driven ? @"true" : @"false"];
}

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
    const base::WeakPtr<ProtectedMac> self = weak_.GetWeakPtr();
    static_cast<AerProtectedView*>(view_).moved = ^{
      // Not from within the move: the windows are still being changed.
      base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
          FROM_HERE, base::BindOnce(&ProtectedMac::Settle, self));
    };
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
    seen_behind_ = told->HasSwitch(kSeenBehind);
    Looks();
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
    // A video of its that is out in the system's small window goes with it.
    [view_ closeAllMediaPresentationsWithCompletionHandler:nil];
    [view_ stopLoading];
    static_cast<AerProtectedView*>(view_).moved = nil;
    [view_ removeFromSuperview];
    [room_ close];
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
    // What a card's button asks is done where something plays: in the frame
    // that last had something playing to tell of, not in one that only sent
    // the site's mark or said that it has nothing.
    const base::DictValue* const words = what.GetIfDict();
    const base::Value* const media = words ? words->Find("media") : nullptr;
    if (!posted_from_ || (media && media->is_dict())) {
      posted_from_ = from;
    }
    if (said_) {
      said_.Run(std::move(what));
    }
  }
  // The person pressed "back to its tab" on the system's small video window.
  // The engine says so before the video lands, so the tab can be brought to
  // the front for it to land in. Said in the words Aer's program would use.
  void Returns() {
    if (said_) {
      base::DictValue word;
      word.Set("front", true);
      said_.Run(base::Value(std::move(word)));
    }
  }
  // A key made here came back from the page unused. What the menu bar would
  // have made of it for a page in front is done for this page alone: all of
  // its text chosen, the last change taken back or made again. Nothing else
  // comes of it.
  void Unused(NSEvent* key) {
    if (key.type != NSEventTypeKeyDown ||
        !(key.modifierFlags & NSEventModifierFlagCommand)) {
      return;
    }
    NSString* const which = key.charactersIgnoringModifiers.lowercaseString;
    if ([which isEqualToString:@"a"]) {
      [view_ selectAll:nil];
    } else if ([which isEqualToString:@"z"]) {
      if (key.modifierFlags & NSEventModifierFlagShift) {
        [view_.undoManager redo];
      } else {
        [view_.undoManager undo];
      }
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
    program_ = program;
    Scripts();
    if (program.empty()) {
      return;
    }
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

  void Picture(bool exact,
               base::OnceCallback<void(std::string)> done) override {
    const Shared<void(std::string)> once =
        base::MakeRefCounted<base::RefCountedData<
            base::OnceCallback<void(std::string)>>>(std::move(done));
    // The engine may take its time over a page it is not drawing; nobody is
    // kept waiting for it for long.
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(
            [](Shared<void(std::string)> late) {
              if (late->data) {
                std::move(late->data).Run(std::string());
              }
            },
            once),
        exact ? base::Seconds(5) : base::Milliseconds(500));
    if (!exact) {
      Snap(false, false, once);
      return;
    }
    RunIn(nil, kMadeForDark, true, false,
          base::BindOnce(&ProtectedMac::Grounded, weak_.GetWeakPtr(), once));
  }

  void Run(const std::string& script,
           bool apart,
           base::OnceCallback<void(base::Value)> done) override {
    RunIn(nil, script, apart, false, std::move(done));
  }

  void Ask(const std::string& script,
           bool apart,
           base::OnceCallback<void(base::Value)> done) override {
    RunIn(nil, script, apart, true, std::move(done));
  }

  void RunWherePosted(const std::string& script,
                      bool apart,
                      base::OnceCallback<void(base::Value)> done) override {
    RunIn(posted_from_, script, apart, false, std::move(done));
  }

  void Attend(bool on, const gfx::Size& size) override {
    attended_ = on;
    if (!size.IsEmpty()) {
      room_size_ = size;
    }
    Settle();
  }

  void SetDriven(bool driven) override {
    if (driven == driven_) {
      return;
    }
    driven_ = driven;
    Scripts();
    [view_ evaluateJavaScript:Wheel(driven)
                      inFrame:nil
               inContentWorld:WKContentWorld.pageWorld
            completionHandler:nil];
  }

  void Press(double x, double y, int clicks) override {
    NSWindow* const in = view_.window;
    if (!in) {
      return;
    }
    // The page's measure is the view's, but for how large the page is drawn.
    const double zoom = view_.pageZoom > 0 ? view_.pageZoom : 1;
    const NSPoint at = [view_ convertPoint:NSMakePoint(x * zoom, y * zoom)
                                    toView:nil];
    [view_ mouseMoved:MouseAt(NSEventTypeMouseMoved, in, at, 0)];
    for (int click = 1; click <= std::clamp(clicks, 1, 3); ++click) {
      [view_ mouseDown:MouseAt(NSEventTypeLeftMouseDown, in, at, click)];
      [view_ mouseUp:MouseAt(NSEventTypeLeftMouseUp, in, at, click)];
    }
  }

  void Key(int code,
           const std::string& types,
           const std::string& plain,
           int held) override {
    NSWindow* const in = view_.window;
    if (!in) {
      return;
    }
    GuardKeys();
    for (const NSEventType type : {NSEventTypeKeyDown, NSEventTypeKeyUp}) {
      NSEvent* const key =
          [NSEvent keyEventWithType:type
                             location:NSZeroPoint
                        modifierFlags:static_cast<NSEventModifierFlags>(held)
                            timestamp:NSProcessInfo.processInfo.systemUptime
                         windowNumber:in.windowNumber
                              context:nil
                           characters:base::SysUTF8ToNSString(types)
          charactersIgnoringModifiers:base::SysUTF8ToNSString(plain)
                            isARepeat:NO
                              keyCode:static_cast<unsigned short>(code)];
      objc_setAssociatedObject(key, &kMadeFor, watcher_,
                               OBJC_ASSOCIATION_RETAIN_NONATOMIC);
      if (type == NSEventTypeKeyDown) {
        [view_ keyDown:key];
      } else {
        [view_ keyUp:key];
      }
    }
  }

  void Type(const std::string& text) override {
    if (!view_.window || text.empty() ||
        ![view_ respondsToSelector:@selector(insertText:replacementRange:)]) {
      return;
    }
    // As a way of writing that is not the keyboard's hands text to a page.
    [static_cast<id>(view_) insertText:base::SysUTF8ToNSString(text)
                      replacementRange:NSMakeRange(NSNotFound, 0)];
  }

 private:
  // What the page said of its ground, on the way to an exact picture of it.
  void Grounded(Shared<void(std::string)> once, base::Value dark) {
    Snap(true, dark.GetIfBool().value_or(false), once);
  }

  void Snap(bool exact, bool dark, Shared<void(std::string)> once) {
    WKSnapshotConfiguration* how = nil;
    if (exact) {
      how = [[WKSnapshotConfiguration alloc] init];
      // A page that no window shows is drawn for the picture alone: there is
      // no next time it is shown to wait for.
      how.afterScreenUpdates = view_.window != nil;
    }
    WKWebView* const view = view_;
    [view_ takeSnapshotWithConfiguration:how
                       completionHandler:^(NSImage* image, NSError* error) {
                         if (once->data) {
                           std::move(once->data)
                               .Run(exact ? Exactly(image, view, dark)
                                          : Packed(image));
                         }
                       }];
  }

  // Where the page stands while the browser's window is not showing it: in
  // the room while something works in it, and nowhere otherwise.
  void Settle() {
    NSWindow* const in = view_.window;
    if (attended_ && !in) {
      if (!room_) {
        room_ = [[AerProtectedRoom alloc]
            initWithContentRect:NSMakeRect(0, 0, 1280, 800)
                      styleMask:NSWindowStyleMaskBorderless
                        backing:NSBackingStoreBuffered
                          defer:NO];
        room_.releasedWhenClosed = NO;
        room_.alphaValue = 0;
        room_.ignoresMouseEvents = YES;
        room_.hasShadow = NO;
        room_.excludedFromWindowsMenu = YES;
        room_.collectionBehavior =
            NSWindowCollectionBehaviorTransient |
            NSWindowCollectionBehaviorIgnoresCycle |
            NSWindowCollectionBehaviorFullScreenNone |
            NSWindowCollectionBehaviorStationary |
            NSWindowCollectionBehaviorCanJoinAllSpaces;
        room_.level = CGWindowLevelForKey(kCGDesktopWindowLevelKey) - 1;
      }
      [room_ setContentSize:room_size_.IsEmpty()
                                ? NSMakeSize(1280, 800)
                                : NSMakeSize(room_size_.width(),
                                             room_size_.height())];
      [room_ setFrameOrigin:NSScreen.screens.firstObject.frame.origin];
      [room_ orderBack:nil];
      view_.hidden = NO;
      view_.frame = room_.contentView.bounds;
      [room_.contentView addSubview:view_];
      [room_ makeFirstResponder:view_];
    } else if (!attended_ && InRoom()) {
      [view_ removeFromSuperview];
    }
    if (room_ && !InRoom()) {
      [room_ orderOut:nil];
    }
    Looks();
    // A page nobody sees is not to take the whole screen.
    view_.configuration.preferences.elementFullscreenEnabled = !InRoom();
  }

  bool InRoom() { return room_ && view_.window == room_; }

  // Tells the engine whether to look if its window can be seen. It is not to
  // look while its page stands in the room, which nobody can see, nor at all
  // where the command line says so.
  void Looks() {
    const SEL looks = NSSelectorFromString(kSetLooks);
    if ([view_ respondsToSelector:looks]) {
      using Takes = void (*)(id, SEL, BOOL);
      reinterpret_cast<Takes>([view_ methodForSelector:looks])(
          view_, looks, !(seen_behind_ || InRoom()));
    }
  }

  // The programs every page to come is given: Aer's own, and while something
  // other than a person is at the wheel, the line that says so to a page
  // that asks.
  void Scripts() {
    WKUserContentController* const pages =
        view_.configuration.userContentController;
    [pages removeAllUserScripts];
    if (!program_.empty()) {
      [pages addUserScript:ProgramOf(program_)];
    }
    if (driven_) {
      [pages addUserScript:[[WKUserScript alloc]
                                 initWithSource:Wheel(true)
                                  injectionTime:
                                      WKUserScriptInjectionTimeAtDocumentStart
                               forMainFrameOnly:NO
                                 inContentWorld:WKContentWorld.pageWorld]];
    }
  }

  void RunIn(WKFrameInfo* frame,
             const std::string& script,
             bool apart,
             bool telling,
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
               if (!once->data) {
                 return;
               }
               if (!telling) {
                 std::move(once->data).Run(std::move(value));
                 return;
               }
               base::DictValue said;
               if (error) {
                 NSString* const why =
                     error.userInfo[@"WKJavaScriptExceptionMessage"];
                 said.Set("error", TextOf(why.length
                                              ? why
                                              : error.localizedDescription));
               } else {
                 said.Set("value", std::move(value));
               }
               std::move(once->data).Run(base::Value(std::move(said)));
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
  // The window nobody sees, once the page has stood in it; whether something
  // other than a person is at work in the page, and at its wheel; and how
  // large the page is to stand there.
  AerProtectedRoom* __strong room_;
  bool attended_ = false;
  bool driven_ = false;
  gfx::Size room_size_;
  // The command line has it that a window behind others counts as seen.
  bool seen_behind_ = false;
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
  base::WeakPtrFactory<ProtectedMac> weak_{this};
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

@implementation AerProtectedRoom

// Only the web engine is told that this window has the keyboard, so that its
// page takes itself for the one that is written in. Whoever else asks hears
// the truth, which is that it never has it.
- (BOOL)isKeyWindow {
  Dl_info from;
  return dladdr(__builtin_return_address(0), &from) && from.dli_fname &&
         [@(from.dli_fname) containsString:@"/WebKit.framework/"];
}

- (BOOL)canBecomeKeyWindow {
  return NO;
}

- (BOOL)canBecomeMainWindow {
  return NO;
}

@end

@implementation AerProtectedView

@synthesize moved = _moved;

// The engine puts the keyboard under the system's lock while a password is
// written in its page, and lifts the lock when it gives the keyboard up. A
// view that is taken out of its window is not asked to give it up, and the
// lock would stay for as long as Aer runs: so it gives it up first.
- (void)viewWillMoveToWindow:(NSWindow*)window {
  NSWindow* const from = self.window;
  if (from && from != window && from.firstResponder == self) {
    [from makeFirstResponder:nil];
  }
  [super viewWillMoveToWindow:window];
}

- (void)viewDidMoveToWindow {
  [super viewDidMoveToWindow];
  if (self.moved) {
    self.moved();
  }
}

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

- (void)unused:(NSEvent*)key {
  if (_owner) {
    _owner->Unused(key);
  }
}

// A page in the window nobody sees has nobody to put a question to.
- (BOOL)unseen:(WKWebView*)webView {
  return !webView.window ||
         [webView.window isKindOfClass:[AerProtectedRoom class]];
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

// A video of the page's is out in the system's small window, and the person
// pressed the button there that sends it back to its tab. The engine asks
// this of whoever shows its pages, without a name of its own in the public
// headers; it is not asked when the window is closed or the page itself
// calls the video home.
- (void)_webViewFullscreenMayReturnToInline:(WKWebView*)webView {
  if (_owner) {
    _owner->Returns();
  }
}

- (void)webView:(WKWebView*)webView
    runJavaScriptAlertPanelWithMessage:(NSString*)message
                      initiatedByFrame:(WKFrameInfo*)frame
                     completionHandler:(void (^)(void))completionHandler {
  NSAlert* const alert = [[NSAlert alloc] init];
  alert.messageText = frame.request.URL.host ?: @"";
  alert.informativeText = message;
  if ([self unseen:webView]) {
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
  if ([self unseen:webView]) {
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
  if ([self unseen:webView]) {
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
