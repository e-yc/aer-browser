// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_shell_handler.h"

#include <algorithm>
#include <optional>
#include <string_view>
#include <utility>
#include <vector>

#include "base/base64.h"
#include "base/command_line.h"
#include "base/containers/flat_map.h"
#include "base/containers/span.h"
#include "base/files/file_util.h"
#include "base/files/important_file_writer.h"
#include "base/functional/bind.h"
#include "base/json/json_reader.h"
#include "base/json/json_writer.h"
#include "base/memory/ref_counted_memory.h"
#include "ui/gfx/image/image.h"
#include "base/no_destructor.h"
#include "base/rand_util.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/strings/utf_string_conversions.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "base/task/thread_pool.h"
#include "base/time/time.h"
#include "chrome/app/chrome_command_ids.h"
#include "chrome/browser/autocomplete/autocomplete_classifier_factory.h"
#include "chrome/browser/devtools/devtools_window.h"
#include "chrome/browser/extensions/extension_action_runner.h"
#include "chrome/browser/extensions/extension_view_host.h"
#include "chrome/browser/extensions/extension_view_host_factory.h"
#include "chrome/browser/ui/extensions/extension_popup_types.h"
#include "chrome/browser/ui/views/extensions/extension_popup.h"
#include "components/sessions/content/session_tab_helper.h"
#include "content/public/browser/site_instance.h"
#include "content/public/browser/storage_partition_config.h"
#include "extensions/browser/extension_action.h"
#include "extensions/browser/extension_action_manager.h"
#include "extensions/browser/extension_registrar.h"
#include "extensions/browser/disable_reason.h"
#include "extensions/browser/ui_util.h"
#include "extensions/browser/unpacked_installer.h"
#include "extensions/common/extension_set.h"
#include "extensions/browser/uninstall_reason.h"
#include "extensions/common/extension.h"
#include "extensions/common/extension_resource.h"
#include "extensions/common/icons/extension_icon_set.h"
#include "extensions/common/manifest_handlers/icons_handler.h"
#include "ui/gfx/codec/png_codec.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/gfx/image/image_skia_rep.h"
#include "ui/views/bubble/bubble_anchor.h"
#include "ui/views/bubble/bubble_border.h"
#include "ui/views/view.h"
#include "base/barrier_callback.h"
#include "chrome/browser/favicon/favicon_service_factory.h"
#include "chrome/browser/history/history_service_factory.h"
#include "components/favicon/core/favicon_service.h"
#include "components/favicon_base/favicon_types.h"
#include "components/find_in_page/find_types.h"
#include "components/zoom/zoom_controller.h"
#include "components/history/core/browser/history_service.h"
#include "components/keyed_service/core/service_access_type.h"
#include "chrome/browser/extensions/extension_util.h"
#include "chrome/browser/profiles/profile.h"
#include "chrome/browser/search/search.h"
#include "chrome/browser/search_engines/template_url_service_factory.h"
#include "components/search_engines/template_url.h"
#include "components/search_engines/template_url_data.h"
#include "components/search_engines/template_url_service.h"
#include "chrome/browser/themes/theme_service.h"
#include "chrome/browser/themes/theme_service_factory.h"
#include "chrome/browser/ui/browser_commands.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/exclusive_access/exclusive_access_manager.h"
#include "chrome/browser/ui/exclusive_access/fullscreen_controller.h"
#include "ui/base/base_window.h"
#include "chrome/browser/ui/navigator/browser_navigator.h"
#include "chrome/browser/ui/navigator/browser_navigator_params.h"
#include "chrome/browser/ui/tabs/tab_enums.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/passwords/manage_passwords_ui_controller.h"
#include "chrome/browser/ui/views/frame/aer/aer_floating.h"
#include "chrome/browser/ui/views/frame/aer/aer_logins.h"
#include "chrome/browser/ui/views/frame/aer/aer_media.h"
#include "chrome/browser/ui/views/frame/aer/aer_protected.h"
#include "components/zoom/page_zoom.h"
#include "third_party/blink/public/common/page/page_zoom.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_host.h"
#include "components/password_manager/core/browser/password_form.h"
#include "components/password_manager/core/common/password_manager_ui.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_ui.h"
#include "components/omnibox/browser/autocomplete_classifier.h"
#include "components/omnibox/browser/autocomplete_match.h"
#include "components/tabs/public/tab_interface.h"
#include "components/viz/common/frame_sinks/copy_output_result.h"
#include "content/public/browser/context_menu_params.h"
#include "content/public/browser/devtools_agent_host.h"
#include "third_party/blink/public/common/context_menu_data/edit_flags.h"
#include "third_party/blink/public/mojom/context_menu/context_menu.mojom.h"
#include "content/public/browser/favicon_status.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/navigation_entry.h"
#include "content/public/browser/navigation_handle.h"
#include "content/public/browser/navigation_throttle.h"
#include "content/public/browser/navigation_throttle_registry.h"
#include "net/base/registry_controlled_domains/registry_controlled_domain.h"
#include "content/public/browser/render_frame_host.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "third_party/metrics_proto/omnibox_event.pb.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/base/clipboard/scoped_clipboard_writer.h"
#include "ui/base/page_transition_types.h"
#include "ui/base/window_open_disposition.h"
#include "ui/gfx/codec/jpeg_codec.h"
#include "url/gurl.h"

namespace aer {

namespace {

const char kHostKey[] = "aer-shell-host";
const int kSavedEntries = 20;

struct HostLink : public base::SupportsUserData::Data {
  explicit HostLink(ShellHost* host) : host(host) {}
  raw_ptr<ShellHost> host;
};

base::flat_map<BrowserWindowInterface*, ShellHandler*>& Handlers() {
  static base::NoDestructor<base::flat_map<BrowserWindowInterface*, ShellHandler*>> map;
  return *map;
}

// What sites have asked the person and not been answered yet. The questions wait
// here and not in a handler, so a shell that comes up anew can put them again.
struct Question {
  base::WeakPtr<content::WebContents> page;
  std::string what;
  base::OnceCallback<void(bool)> answer;
};

std::map<std::string, Question>& Questions() {
  static base::NoDestructor<std::map<std::string, Question>> map;
  return *map;
}

base::FilePath SessionFile(Profile* profile) {
  return profile->GetPath().AppendASCII("aer-session.json");
}

base::Value ReadSession(base::FilePath file) {
  std::string text;
  if (!base::ReadFileToString(file, &text)) {
    return base::Value();
  }
  std::optional<base::Value> parsed =
      base::JSONReader::Read(text, base::JSON_PARSE_RFC);
  return parsed ? std::move(*parsed) : base::Value();
}

void WriteSession(base::FilePath file, std::string text) {
  if (!base::ImportantFileWriter::WriteFileAtomically(file, text)) {
    LOG(ERROR) << "Aer: the session file could not be written";
  }
}

// The shell's own pages have aer:// addresses; here they are served from the
// shell's folder.
GURL Inward(const std::string& address) {
  const std::string prefix = "aer://";
  if (base::StartsWith(address, prefix)) {
    std::string rest = address.substr(prefix.size());
    size_t slash = rest.find('/');
    std::string name = rest.substr(0, slash);
    std::string tail = slash == std::string::npos ? "" : rest.substr(slash + 1);
    return GURL("chrome://aer/" + name + ".html" + tail);
  }
  return GURL(address);
}

GURL MarkedBy(const GURL& url);

std::string Outward(const GURL& url) {
  // The empty page Chromium keeps for a tab the other engine draws is named
  // by the address it stands for.
  if (const GURL address = MarkedBy(url); address.is_valid()) {
    return address.spec();
  }
  if (url.SchemeIs("chrome") && url.host() == kShellHost) {
    std::string path(url.path());
    const std::string suffix = ".html";
    if (path.size() > suffix.size() + 1 && base::EndsWith(path, suffix)) {
      std::string name = path.substr(1, path.size() - suffix.size() - 1);
      return "aer://" + name + "/" +
             (url.has_ref() ? "#" + std::string(url.ref()) : "");
    }
  }
  return url.spec();
}

// The id the debugging channel knows a tab by, which is how the host program
// and the shell name the same tab to each other.
std::string TargetOf(content::WebContents* contents) {
  return content::DevToolsAgentHost::GetOrCreateFor(contents)->GetId();
}

std::string NewId() {
  return "c" + base::HexEncode(base::RandBytesAsString(5));
}

// Which of the shell's tabs a page is, kept with the page itself. Should the
// shell's process die, all the rest goes with it, and the shell that takes its
// place finds its tabs again by this.
constexpr char kTabKey[] = "aer_tab";
struct TabOf : public base::SupportsUserData::Data {
  explicit TabOf(const std::string& id) : id(id) {}
  const std::string id;
};
std::string KnownAs(content::WebContents* contents) {
  const auto* tab = static_cast<TabOf*>(contents->GetUserData(kTabKey));
  return tab ? tab->id : std::string();
}

// The page Chromium keeps for a tab while the computer's own engine draws it:
// an empty one, whose address says where the tab stood when it was handed
// over. Going back and forth through the tab's history comes by it, and finds
// the way again. No page of the web can name it: the word in it is made anew
// at every run.
const std::string& MarkWord() {
  static const base::NoDestructor<std::string> word(
      "aer-" + base::HexEncode(base::RandBytesAsString(8)) + "=");
  return *word;
}

GURL MarkFor(const GURL& address) {
  return GURL("about:blank#" + MarkWord() + address.spec());
}

// The address such a page stands for, or none.
GURL MarkedBy(const GURL& url) {
  if (!url.IsAboutBlank() || !url.has_ref()) {
    return GURL();
  }
  const std::string ref(url.ref());
  return base::StartsWith(ref, MarkWord())
             ? GURL(ref.substr(MarkWord().size()))
             : GURL();
}

// The page that engine draws for a tab, kept with Chromium's page for it: it
// goes when the tab goes, and stays when the shell is loaded anew.
constexpr char kDrawnKey[] = "aer_protected";
struct DrawnFor : public base::SupportsUserData::Data {
  std::unique_ptr<Protected> page;
  // Whether Chromium's page has come to rest on the mark.
  bool marked = false;
  // Handed over by the person's own word, not because its site is on the
  // list: a change of the list leaves it be.
  bool by_hand = false;
  // How the page it is going to was asked for, by name or by a link; and the
  // last page written into the history, with the title written there.
  ui::PageTransition how = ui::PAGE_TRANSITION_LINK;
  GURL recorded;
  std::string titled;
  // What Aer's program in the page last said plays there, in the words used
  // for Chromium's pages, and the site's mark as it found it.
  base::Value media;
  std::string icon;
  // What is being looked for in the page, and which of its places is shown.
  std::string sought;
  int found_at = 0;
  // The site the page's size was last set for.
  std::string sized_for;
};

// The program put into every page that engine draws. The shell hands it over,
// so it is renewed with the shell and not only with the browser.
std::string& PageProgram() {
  static base::NoDestructor<std::string> program;
  return *program;
}

// A site's mark found by that program goes where Chromium keeps such marks,
// from where the sites gone to most take theirs.
void KeepIcon(Profile* profile,
              const GURL& page,
              const std::string& from,
              const std::string& picture) {
  const size_t comma = picture.find(',');
  std::optional<std::vector<uint8_t>> bytes =
      comma == std::string::npos
          ? std::nullopt
          : base::Base64Decode(std::string_view(picture).substr(comma + 1));
  favicon::FaviconService* const icons =
      bytes && page.SchemeIsHTTPOrHTTPS()
          ? FaviconServiceFactory::GetForProfile(
                profile, ServiceAccessType::EXPLICIT_ACCESS)
          : nullptr;
  if (!icons) {
    return;
  }
  const GURL icon(from);
  icons->MergeFavicon(
      page, icon.SchemeIsHTTPOrHTTPS() ? icon : page.Resolve("/favicon.ico"),
      favicon_base::IconType::kFavicon,
      base::MakeRefCounted<base::RefCountedBytes>(std::move(*bytes)),
      gfx::Size(64, 64));
}
DrawnFor* DrawnOf(content::WebContents* contents) {
  return contents ? static_cast<DrawnFor*>(contents->GetUserData(kDrawnKey))
                  : nullptr;
}
Protected* PageOf(content::WebContents* contents) {
  DrawnFor* const drawn = DrawnOf(contents);
  return drawn ? drawn->page.get() : nullptr;
}

// What that engine shows goes into the history Chromium keeps: the sites gone
// to most, and the addresses offered as one is written, come from there.
void Remember(Profile* profile, DrawnFor* drawn, const Protected::Seen& seen) {
  history::HistoryService* const history =
      seen.loading || !seen.url.SchemeIsHTTPOrHTTPS()
          ? nullptr
          : HistoryServiceFactory::GetForProfile(
                profile, ServiceAccessType::EXPLICIT_ACCESS);
  if (!history) {
    return;
  }
  if (seen.url != drawn->recorded) {
    history->AddPage(seen.url, base::Time::Now(), 0, 0, GURL(),
                     history::RedirectList(), drawn->how,
                     history::SOURCE_BROWSED,
                     history::VisitResponseCodeCategory::kNot404, false);
    drawn->recorded = seen.url;
    drawn->titled.clear();
    // What follows is come to by the page's own links, until an address is
    // written again.
    drawn->how = ui::PAGE_TRANSITION_LINK;
  }
  if (!seen.title.empty() && seen.title != drawn->titled) {
    history->SetPageTitle(seen.url, base::UTF8ToUTF16(seen.title));
    drawn->titled = seen.title;
  }
}

// An extension's icon file as data the shell's page may show.
std::string ReadIcon(base::FilePath file) {
  std::string bytes;
  if (!base::ReadFileToStringWithMaxSize(file, &bytes, 512 * 1024) ||
      bytes.empty()) {
    return std::string();
  }
  const std::string kind =
      file.MatchesExtension(FILE_PATH_LITERAL(".svg"))
          ? "image/svg+xml"
          : file.MatchesExtension(FILE_PATH_LITERAL(".jpg")) ||
                    file.MatchesExtension(FILE_PATH_LITERAL(".jpeg"))
                ? "image/jpeg"
                : file.MatchesExtension(FILE_PATH_LITERAL(".webp"))
                      ? "image/webp"
                      : "image/png";
  return "data:" + kind + ";base64," + base::Base64Encode(bytes);
}

// The page's rectangle as the shell gave it: {x, y, width, height}.
gfx::Rect RectOf(const base::DictValue& box) {
  return gfx::Rect(static_cast<int>(box.FindDouble("x").value_or(0) + 0.5),
                   static_cast<int>(box.FindDouble("y").value_or(0) + 0.5),
                   static_cast<int>(box.FindDouble("width").value_or(0) + 0.5),
                   static_cast<int>(box.FindDouble("height").value_or(0) + 0.5));
}

}  // namespace

// static
void ShellHost::Attach(content::WebContents* shell, ShellHost* host) {
  if (host) {
    shell->SetUserData(kHostKey, std::make_unique<HostLink>(host));
  } else {
    shell->RemoveUserData(kHostKey);
  }
}

// static
ShellHost* ShellHost::For(content::WebContents* shell) {
  auto* link = static_cast<HostLink*>(shell->GetUserData(kHostKey));
  return link ? link->host.get() : nullptr;
}

bool SendShortcut(BrowserWindowInterface* browser, const std::string& name) {
  ShellHandler* handler = ShellHandler::For(browser);
  if (!handler) {
    return false;
  }
  handler->Emit("shortcut", base::Value(name));
  return true;
}

void LeaveFullscreen(BrowserWindowInterface* browser) {
  // A window that is just opening has none of these yet.
  ExclusiveAccessManager* const access = ExclusiveAccessManager::From(browser);
  if (!access) {
    return;
  }
  FullscreenController* const controller = access->fullscreen_controller();
  if (content::WebContents* const page = controller->exclusive_access_tab()) {
    controller->ExitFullscreenModeForTab(page);
  }
}

content::WebContents* PeekIn(BrowserWindowInterface* browser) {
  ShellHandler* const handler = ShellHandler::For(browser);
  return handler ? handler->Peek() : nullptr;
}

namespace {

// The shell's name for what a browser command does, or nothing if that command
// is not the shell's to answer.
std::string ShortcutFor(int command_id) {
  // Ctrl+1 to Ctrl+8 are the first eight tabs in the sidebar; Ctrl+9 the ninth.
  if (command_id >= IDC_SELECT_TAB_0 && command_id <= IDC_SELECT_TAB_7) {
    return "tab-" + base::NumberToString(command_id - IDC_SELECT_TAB_0 + 1);
  }
  switch (command_id) {
    case IDC_NEW_TAB:
    case IDC_TAB_SEARCH:
      // The command bar finds open tabs as well.
      return "new-tab";
    case IDC_CLOSE_TAB:
      return "close-tab";
    case IDC_FOCUS_LOCATION:
      return "focus-address";
    case IDC_FOCUS_SEARCH:
      // Ctrl+E, which in Aer opens the agent.
      return "agent";
    case IDC_SELECT_NEXT_TAB:
    case IDC_CYCLE_TO_NEXT_TAB:
      // Ctrl+Tab is the second of these. Chromium's own order of tabs knows
      // nothing of spaces, pins and tabs that are asleep.
      return "next-tab";
    case IDC_SELECT_PREVIOUS_TAB:
    case IDC_CYCLE_TO_PREV_TAB:
      return "previous-tab";
    case IDC_RESTORE_TAB:
      return "reopen-tab";
    case IDC_BOOKMARK_THIS_TAB:
      return "toggle-pin";
    case IDC_SAVE_PAGE:
      return "toggle-sidebar";
    case IDC_SHOW_HISTORY:
      return "history";
    case IDC_SELECT_LAST_TAB:
      return "tab-9";
    case IDC_FIND:
      // The shell has its own find bar.
      return "find";
    case IDC_FIND_NEXT:
      return "find-next";
    case IDC_FIND_PREVIOUS:
      return "find-previous";
    case IDC_DEV_TOOLS_INSPECT:
      // Ctrl+Shift+C, which in Aer copies the page's address.
      return "copy-link";
    case IDC_NEW_TAB_TO_RIGHT:
      // Ctrl+`, which in Aer opens a terminal. (Chromium binds no key to this
      // command; Aer's key for terminals is bound to it.)
      return "new-terminal";
    case IDC_OPTIONS:
      return "settings";
    default:
      return std::string();
  }
}

}  // namespace

bool AnswersCommand(BrowserWindowInterface* browser, int command_id) {
  return !ShortcutFor(command_id).empty() && ShellHandler::For(browser);
}

bool HandleCommand(BrowserWindowInterface* browser, int command_id) {
  if (!ShellHandler::For(browser)) {
    return false;
  }
  // Chromium would split its own strip, which nobody sees. In Aer two tabs are
  // put side by side in the sidebar.
  if (command_id == IDC_NEW_SPLIT_TAB) {
    return true;
  }
  // Larger and smaller is Chromium's to do for its own pages. For a page the
  // computer's own engine draws it is done here.
  if (command_id == IDC_ZOOM_PLUS || command_id == IDC_ZOOM_MINUS ||
      command_id == IDC_ZOOM_NORMAL) {
    return ShellHandler::For(browser)->ZoomFront(
        command_id == IDC_ZOOM_PLUS ? 1 : command_id == IDC_ZOOM_MINUS ? -1 : 0);
  }
  const std::string name = ShortcutFor(command_id);
  if (name.empty()) {
    return false;
  }
  // These two have nothing to show; for any other the shell has to be seen.
  if (command_id != IDC_DEV_TOOLS_INSPECT &&
      command_id != IDC_BOOKMARK_THIS_TAB) {
    LeaveFullscreen(browser);
  }
  return SendShortcut(browser, name);
}

bool ShowPageMenu(content::WebContents* contents,
                  const content::ContextMenuParams& params) {
  for (const auto& [window, handler] : Handlers()) {
    if (handler->PageMenu(contents, params)) {
      return true;
    }
  }
  return false;
}

bool ShellHandler::PageMenu(content::WebContents* contents,
                            const content::ContextMenuParams& params) {
  const std::string id = IdOf(contents);
  if (id.empty()) {
    return false;
  }
  menu_point_ = gfx::Point(params.x, params.y);
  std::u16string selection;
  base::TrimWhitespace(params.selection_text, base::TRIM_ALL, &selection);
  base::DictValue menu;
  menu.Set("id", id);
  menu.Set("x", params.x);
  menu.Set("y", params.y);
  menu.Set("link", params.link_url.is_valid() ? params.link_url.spec() : "");
  menu.Set("image",
           params.media_type == blink::mojom::ContextMenuDataMediaType::kImage
               ? params.src_url.spec()
               : "");
  menu.Set("selection", base::UTF16ToUTF8(selection));
  menu.Set("editable", params.is_editable);
  menu.Set("canCopy",
           (params.edit_flags & blink::ContextMenuDataEditFlags::kCanCopy) != 0);
  menu.Set("canPaste",
           (params.edit_flags & blink::ContextMenuDataEditFlags::kCanPaste) != 0);
  menu.Set("scroll", "own");
  menu.Set("host", contents->GetVisibleURL().GetHost());
  menu.Set("boosted", false);
  Emit("page:menu", base::Value(std::move(menu)));
  return true;
}

bool IsAerTab(content::WebContents* contents) {
  for (const auto& [window, handler] : Handlers()) {
    if (handler->Holds(contents)) {
      return true;
    }
  }
  return false;
}

std::string AskPermission(content::WebContents* contents,
                          const std::string& what,
                          base::OnceCallback<void(bool)> answer) {
  for (const auto& [window, handler] : Handlers()) {
    if (handler->Holds(contents)) {
      return handler->AskPermission(contents, what, std::move(answer));
    }
  }
  return std::string();
}

void CancelPermission(const std::string& ask) {
  Questions().erase(ask);
}

std::string ShellHandler::AskPermission(
    content::WebContents* contents,
    const std::string& what,
    base::OnceCallback<void(bool)> answer) {
  const std::string ask = NewId();
  Questions()[ask] = {contents->GetWeakPtr(), what, std::move(answer)};
  // The question stands in the shell's bar, which this page may be covering.
  if (contents->IsFullscreen()) {
    if (BrowserWindowInterface* const window = browser()) {
      LeaveFullscreen(window);
    }
  }
  Ask(ask);
  return ask;
}

void ShellHandler::Ask(const std::string& ask) {
  const Question& waiting = Questions()[ask];
  if (!waiting.page) {
    return;
  }
  base::DictValue question;
  question.Set("ask", ask);
  question.Set("host", waiting.page->GetVisibleURL().GetHost());
  question.Set("what", waiting.what);
  Emit("permission:ask", base::Value(std::move(question)));
}

bool ShellHandler::PeekInstead(content::WebContents* contents,
                               const GURL& url) {
  const std::string id = IdOf(contents);
  if (id.empty() || !peeks_ || !pinned_.contains(id)) {
    return false;
  }
  base::DictValue link;
  link.Set("url", url.spec());
  link.Set("parentId", id);
  Emit("glance:open", base::Value(std::move(link)));
  return true;
}

namespace {

// A link clicked in a pinned tab that leads to another site opens as a peek
// over the tab, which stays where it was.
class GlanceThrottle : public content::NavigationThrottle {
 public:
  explicit GlanceThrottle(content::NavigationThrottleRegistry& registry)
      : content::NavigationThrottle(registry) {}

  ThrottleCheckResult WillStartRequest() override { return Look(true); }
  ThrottleCheckResult WillRedirectRequest() override { return Look(false); }

  const char* GetNameForLogging() override { return "AerGlanceThrottle"; }

 private:
  ThrottleCheckResult Look(bool setting_out) {
    content::NavigationHandle* handle = navigation_handle();
    content::WebContents* contents = handle->GetWebContents();
    const GURL from = contents->GetLastCommittedURL();
    const GURL& to = handle->GetURL();
    // A site that plays protected video is the other engine's to draw,
    // however the tab comes to it.
    if (handle->IsInPrimaryMainFrame() && !handle->IsPost() &&
        to.SchemeIsHTTPOrHTTPS()) {
      for (const auto& [window, handler] : Handlers()) {
        if (handler->ProtectInstead(contents, to,
                                    handle->GetPageTransition())) {
          return CANCEL_AND_IGNORE;
        }
      }
    }
    if (!setting_out) {
      return PROCEED;
    }
    if (!handle->IsInPrimaryMainFrame() || !handle->IsRendererInitiated() ||
        !handle->HasUserGesture() || !from.SchemeIsHTTPOrHTTPS() ||
        !to.SchemeIsHTTPOrHTTPS() ||
        net::registry_controlled_domains::SameDomainOrHost(
            from, to,
            net::registry_controlled_domains::INCLUDE_PRIVATE_REGISTRIES)) {
      return PROCEED;
    }
    for (const auto& [window, handler] : Handlers()) {
      if (handler->PeekInstead(contents, to)) {
        return CANCEL_AND_IGNORE;
      }
    }
    return PROCEED;
  }
};

}  // namespace

void AddGlanceThrottle(content::NavigationThrottleRegistry& registry) {
  if (Enabled()) {
    registry.AddThrottle(std::make_unique<GlanceThrottle>(registry));
  }
}

// What typed words are searched with. Chromium knows the common engines by
// their keyword; one it does not know is added.
void ShellHandler::SearchWith(const std::string& engine, bool retry) {
  BrowserWindowInterface* window = browser();
  TemplateURLService* service =
      window ? TemplateURLServiceFactory::GetForProfile(window->GetProfile())
             : nullptr;
  if (!service) {
    return;
  }
  if (!service->loaded()) {
    service->Load();
    if (retry) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&ShellHandler::SearchWith, weak_.GetWeakPtr(), engine,
                         false),
          base::Seconds(2));
    }
    return;
  }
  const std::u16string keyword =
      engine == "duckduckgo" ? u"duckduckgo.com"
      : engine == "bing"     ? u"bing.com"
      : engine == "kagi"     ? u"kagi.com"
                              : u"google.com";
  TemplateURL* found = service->GetTemplateURLForKeyword(keyword);
  if (!found && engine == "kagi") {
    TemplateURLData kagi;
    kagi.SetShortName(u"Kagi");
    kagi.SetKeyword(keyword);
    kagi.SetURL("https://kagi.com/search?q={searchTerms}");
    found = service->Add(std::make_unique<TemplateURL>(kagi));
  }
  if (found && service->CanMakeDefault(found) &&
      service->GetDefaultSearchProvider() != found) {
    service->SetUserSelectedDefaultSearchProvider(found);
  }
}

void ShellHandler::CompanionFocused() {
  content::WebContents* beside = host() ? host()->GetCompanion() : nullptr;
  const std::string id = beside ? IdOf(beside) : std::string();
  if (!id.empty()) {
    Emit("split:focus", base::Value(id));
  }
}

void TellShells(const std::string& channel, const base::Value& payload) {
  for (const auto& [window, handler] : Handlers()) {
    handler->Emit(channel, payload.Clone());
  }
}

bool OfferLogin(content::WebContents* contents) {
  for (const auto& [window, handler] : Handlers()) {
    if (handler->Holds(contents)) {
      handler->OfferLogin(contents);
      return true;
    }
  }
  return false;
}

void ShellHandler::OfferLogin(content::WebContents* active) {
  ManagePasswordsUIController* controller =
      ManagePasswordsUIController::FromWebContents(active);
  if (!controller) {
    return;
  }
  const password_manager::ui::State state = controller->GetState();
  const bool update =
      state == password_manager::ui::PENDING_PASSWORD_UPDATE_STATE;
  if (!update && state != password_manager::ui::PENDING_PASSWORD_STATE) {
    return;
  }
  const std::string offer = NewId();
  login_offers_[offer] = active->GetWeakPtr();
  base::DictValue asked;
  asked.Set("offer", offer);
  asked.Set("host", controller->GetOrigin().host());
  asked.Set("user",
            base::UTF16ToUTF8(controller->GetPendingPassword().username_value));
  asked.Set("update", update);
  Emit("login:offer", base::Value(std::move(asked)));
}

ShellHandler::ShellHandler() = default;

ShellHandler::~ShellHandler() {
  for (auto it = Handlers().begin(); it != Handlers().end();) {
    it = it->second == this ? Handlers().erase(it) : std::next(it);
  }
}

// static
ShellHandler* ShellHandler::For(BrowserWindowInterface* browser) {
  auto it = Handlers().find(browser);
  return it == Handlers().end() ? nullptr : it->second;
}

void ShellHandler::RegisterMessages() {
  web_ui()->RegisterMessageCallback(
      "aer", base::BindRepeating(&ShellHandler::OnMessage,
                                 base::Unretained(this)));
}

void ShellHandler::OnJavascriptDisallowed() {
  weak_.InvalidateWeakPtrs();
}

// A window whose tab strip empties is closed by Chromium, so every Aer
// window holds one blank tab the shell never hears about.
void ShellHandler::EnsureAnchor() {
  BrowserWindowInterface* window = browser();
  if (anchor_ || !window) {
    return;
  }
  NavigateParams params(window, GURL("about:blank"),
                        ui::PAGE_TRANSITION_AUTO_TOPLEVEL);
  params.disposition = ui::mojom::WindowOpenDisposition::kNewBackgroundTab;
  creating_ = true;
  Navigate(&params);
  creating_ = false;
  anchor_ = params.navigated_or_inserted_contents.get();
}

void ShellHandler::Keep(const std::string& id, content::WebContents* contents) {
  tabs_[id] = contents;
  contents->SetUserData(kTabKey, std::make_unique<TabOf>(id));
  auto* finder = find_in_page::FindTabHelper::FromWebContents(contents);
  if (finder && !finds_.IsObservingSource(finder)) {
    finds_.AddObservation(finder);
  }
  media_[id] = std::make_unique<TabMedia>(
      contents, base::BindRepeating(&ShellHandler::MediaChanged,
                                    base::Unretained(this), id));
  if (Protected* const page = PageOf(contents)) {
    Listen(id, page);
  }
}

void ShellHandler::Drop(const std::string& id) {
  content::WebContents* contents = Find(id);
  if (!contents) {
    return;
  }
  auto* finder = find_in_page::FindTabHelper::FromWebContents(contents);
  if (finder && finds_.IsObservingSource(finder)) {
    finds_.RemoveObservation(finder);
  }
  if (shown_ == id) {
    shown_.clear();
    host()->SetProtected(gfx::NativeView());
  }
  taken_back_.erase(id);
  left_marks_.erase(id);
  tabs_.erase(id);
  contents->RemoveUserData(kTabKey);
  // Nothing plays in a tab that is gone, or asleep.
  media_.erase(id);
  MediaChanged(id);
}

void ShellHandler::TellAdopted(content::WebContents* contents, bool active) {
  base::DictValue made;
  made.Set("id", IdOf(contents));
  made.Set("target", TargetOf(contents));
  made.Set("url", Outward(contents->GetVisibleURL()));
  made.Set("active", active);
  Emit("tab:adopted", base::Value(std::move(made)));
  Report(contents);
}

void ShellHandler::MediaChanged(const std::string& id) {
  auto playing = media_.find(id);
  base::DictValue update;
  update.Set("id", id);
  // For a tab the other engine draws, what plays is what its page said.
  if (DrawnFor* const drawn = DrawnOf(Find(id))) {
    update.Set("media", drawn->media.Clone());
    Emit("media:update", base::Value(std::move(update)));
    return;
  }
  update.Set("media", playing == media_.end() ? base::Value()
                                              : playing->second->Report());
  Emit("media:update", base::Value(std::move(update)));
}

void ShellHandler::OnFindResultAvailable(content::WebContents* contents) {
  const std::string id = IdOf(contents);
  auto* finder = find_in_page::FindTabHelper::FromWebContents(contents);
  if (id.empty() || !finder) {
    return;
  }
  base::DictValue result;
  result.Set("id", id);
  result.Set("matches", std::max(0, finder->find_result().number_of_matches()));
  result.Set("active",
             std::max(0, finder->find_result().active_match_ordinal()));
  Emit("find:result", base::Value(std::move(result)));
}

void ShellHandler::OnFindTabHelperDestroyed(
    find_in_page::FindTabHelper* helper) {
  if (finds_.IsObservingSource(helper)) {
    finds_.RemoveObservation(helper);
  }
}

void ShellHandler::OnDownloadCreated(content::DownloadManager* manager,
                                     download::DownloadItem* item) {
  if (!items_.IsObservingSource(item)) {
    items_.AddObservation(item);
  }
  OnDownloadUpdated(item);
}

void ShellHandler::ManagerGoingDown(content::DownloadManager* manager) {
  items_.RemoveAllObservations();
  downloads_.Reset();
}

void ShellHandler::OnDownloadUpdated(download::DownloadItem* item) {
  const base::FilePath& file = item->GetTargetFilePath();
  if (file.empty()) {
    return;
  }
  const download::DownloadItem::DownloadState state = item->GetState();
  base::DictValue update;
  update.Set("id", item->GetGuid());
  update.Set("name", file.BaseName().AsUTF8Unsafe());
  update.Set("file", file.AsUTF8Unsafe());
  update.Set("received", static_cast<double>(item->GetReceivedBytes()));
  update.Set("total", static_cast<double>(item->GetTotalBytes()));
  update.Set("state", state == download::DownloadItem::IN_PROGRESS
                          ? "going"
                          : state == download::DownloadItem::COMPLETE
                                ? "done"
                                : "failed");
  Emit("download:update", base::Value(std::move(update)));
}

void ShellHandler::OnDownloadDestroyed(download::DownloadItem* item) {
  if (items_.IsObservingSource(item)) {
    items_.RemoveObservation(item);
  }
}

bool ShellHandler::IsBlocker(const extensions::Extension& extension) const {
  return !blocker_.empty() &&
         base::FilePath::CompareEqualIgnoreCase(
             extension.path().StripTrailingSeparators().value(),
             blocker_.value());
}

// Puts the blocker on or off, as the setting says. It may be among the
// extensions that are off, so every installed one is looked at.
void ShellHandler::ApplyBlocking() {
  BrowserWindowInterface* window = browser();
  if (!window || blocker_.empty()) {
    return;
  }
  Profile* profile = window->GetProfile();
  extensions::ExtensionRegistry* registry =
      extensions::ExtensionRegistry::Get(profile);
  std::string id;
  for (const auto& extension : registry->GenerateInstalledExtensionsSet()) {
    if (IsBlocker(*extension)) {
      id = extension->id();
    }
  }
  if (id.empty()) {
    return;
  }
  const bool on = registry->enabled_extensions().Contains(id);
  if (blocking_ && !on) {
    extensions::ExtensionRegistrar::Get(profile)->EnableExtension(id);
  } else if (!blocking_ && on) {
    extensions::ExtensionRegistrar::Get(profile)->DisableExtension(
        id, {extensions::disable_reason::DISABLE_USER_ACTION});
  }
}

base::Value ShellHandler::ExtensionList() {
  base::ListValue list;
  BrowserWindowInterface* window = browser();
  if (!window) {
    return base::Value(std::move(list));
  }
  for (const auto& extension :
       extensions::ExtensionRegistry::Get(window->GetProfile())
           ->enabled_extensions()) {
    if (!extensions::ui_util::ShouldDisplayInExtensionSettings(*extension) ||
        IsBlocker(*extension)) {
      continue;
    }
    base::DictValue item;
    item.Set("id", extension->id());
    item.Set("name", extension->name());
    item.Set("version", extension->VersionString());
    list.Append(std::move(item));
  }
  return base::Value(std::move(list));
}

// Several changes in a row (a tab switch touches every extension) make one
// report.
void ShellHandler::ActionsChanged() {
  if (actions_due_) {
    return;
  }
  actions_due_ = true;
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&ShellHandler::SendActions, weak_.GetWeakPtr()),
      base::Milliseconds(40));
}

void ShellHandler::SendActions() {
  actions_due_ = false;
  BrowserWindowInterface* window = browser();
  if (!window) {
    return;
  }
  Profile* profile = window->GetProfile();
  content::WebContents* active =
      window->GetTabStripModel()->GetActiveWebContents();
  const int tab =
      active ? sessions::SessionTabHelper::IdForTab(active).id() : -1;
  extensions::ExtensionActionManager* manager =
      extensions::ExtensionActionManager::Get(profile);
  base::ListValue list;
  for (const auto& extension :
       extensions::ExtensionRegistry::Get(profile)->enabled_extensions()) {
    if (!extensions::ui_util::ShouldDisplayInExtensionSettings(*extension) ||
        IsBlocker(*extension)) {
      continue;
    }
    extensions::ExtensionAction* action =
        manager->GetExtensionAction(*extension);
    if (!action) {
      continue;
    }
    base::DictValue item;
    item.Set("id", extension->id());
    const std::string title = action->GetTitle(tab);
    item.Set("title", title.empty() ? extension->name() : title);
    item.Set("badge", action->GetDisplayBadgeText(tab));
    item.Set("enabled", action->GetIsVisible(tab));
    // An icon the extension drew for this tab wins over the one it came with.
    std::string icon;
    const gfx::Image drawn = action->GetExplicitlySetIcon(tab);
    if (!drawn.IsEmpty()) {
      const SkBitmap bitmap =
          drawn.AsImageSkia().GetRepresentation(2.0f).GetBitmap();
      std::optional<std::vector<uint8_t>> png =
          gfx::PNGCodec::EncodeBGRASkBitmap(bitmap, false);
      if (png) {
        icon = "data:image/png;base64," + base::Base64Encode(*png);
      }
    }
    if (icon.empty()) {
      icon = ActionIcon(*extension, action);
    }
    item.Set("icon", icon);
    list.Append(std::move(item));
  }
  Emit("actions:update", base::Value(std::move(list)));
}

std::string ShellHandler::ActionIcon(const extensions::Extension& extension,
                                     extensions::ExtensionAction* action) {
  std::string path;
  if (const ExtensionIconSet* set = action->default_icon()) {
    path = set->Get(32, ExtensionIconSet::Match::kBigger);
    if (path.empty()) {
      path = set->Get(32, ExtensionIconSet::Match::kSmaller);
    }
  }
  if (path.empty()) {
    extensions::ExtensionResource found =
        extensions::IconsInfo::GetIconResource(
            &extension, 32, ExtensionIconSet::Match::kBigger);
    if (found.empty()) {
      found = extensions::IconsInfo::GetIconResource(
          &extension, 32, ExtensionIconSet::Match::kSmaller);
    }
    path = found.relative_path().AsUTF8Unsafe();
  }
  base::TrimString(path, "/", &path);
  if (path.empty()) {
    return std::string();
  }
  const std::string key = "extension:" + extension.id() + ":" + path;
  auto kept = icons_.find(key);
  if (kept != icons_.end()) {
    return kept->second;
  }
  // Read once, off this thread; the buttons are sent again when it is in.
  icons_.emplace(key, std::string());
  base::ThreadPool::PostTaskAndReplyWithResult(
      FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_VISIBLE},
      base::BindOnce(&ReadIcon,
                     extension.path().Append(base::FilePath::FromUTF8Unsafe(path))),
      base::BindOnce(&ShellHandler::GotActionIcon, weak_.GetWeakPtr(), key));
  return std::string();
}

void ShellHandler::GotActionIcon(const std::string& key, std::string data) {
  if (data.empty()) {
    return;
  }
  icons_[key] = std::move(data);
  ActionsChanged();
}

void ShellHandler::OnExtensionActionUpdated(
    extensions::ExtensionAction* extension_action,
    content::WebContents* web_contents,
    content::BrowserContext* browser_context) {
  ActionsChanged();
}

// A page made larger or smaller: the top bar says how large it now is.
void ShellHandler::ZoomChanged(
    const content::HostZoomMap::ZoomLevelChange& change) {
  BrowserWindowInterface* window = browser();
  content::WebContents* active =
      window ? window->GetTabStripModel()->GetActiveWebContents() : nullptr;
  // Pages of the other engine's follow Chromium's book of sizes as well.
  for (const auto& [id, contents] : tabs_) {
    if (DrawnOf(contents)) {
      SizeProtected(contents);
    }
  }
  zoom::ZoomController* zoom =
      active && Holds(active) && !DrawnOf(active)
          ? zoom::ZoomController::FromWebContents(active)
          : nullptr;
  if (zoom) {
    Emit("note", base::Value(base::NumberToString(zoom->GetZoomPercent()) + "%"));
  }
}

void ShellHandler::OnShuttingDown() {
  actions_.Reset();
}

void ShellHandler::OnExtensionLoaded(content::BrowserContext* browser_context,
                                     const extensions::Extension* extension) {
  if (IsBlocker(*extension) && !blocking_) {
    // Loaded afresh while the setting says no. Not from inside this notice.
    base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
        FROM_HERE,
        base::BindOnce(&ShellHandler::ApplyBlocking, weak_.GetWeakPtr()));
  }
  ActionsChanged();
}

void ShellHandler::OnExtensionUnloaded(
    content::BrowserContext* browser_context,
    const extensions::Extension* extension,
    extensions::UnloadedExtensionReason reason) {
  ActionsChanged();
}

void ShellHandler::OnShutdown(extensions::ExtensionRegistry* registry) {
  extensions_.Reset();
}

void ShellHandler::GotHistory(int call, history::QueryResults results) {
  base::ListValue list;
  for (const history::URLResult& visit : results) {
    base::DictValue entry;
    const std::string title = base::UTF16ToUTF8(visit.title());
    entry.Set("url", visit.url().spec());
    entry.Set("title", title.empty() ? visit.url().spec() : title);
    entry.Set("last", visit.visit_time().InMillisecondsFSinceUnixEpoch());
    list.Append(std::move(entry));
  }
  Reply(call, base::Value(std::move(list)));
}

// The sites gone to most, from the pages gone to most: the pages of a site
// count together, and the site is shown by its front door. Each comes with its
// mark out of the browser's own keeping, so nothing is fetched for the page a
// new tab opens on.
void ShellHandler::GotTop(int call, history::MostVisitedURLList pages) {
  BrowserWindowInterface* const window = browser();
  if (!window) {
    Reply(call, base::Value(base::ListValue()));
    return;
  }
  Profile* const profile = window->GetProfile();
  TemplateURLService* const engines =
      TemplateURLServiceFactory::GetForProfile(profile);
  struct Site {
    std::string host;
    GURL page;
    double score = 0;
  };
  std::vector<Site> sites;
  for (const history::MostVisitedURL& page : pages) {
    if (!page.url.SchemeIsHTTPOrHTTPS()) {
      continue;
    }
    // A search is no visit to the place that searches. Searches made before
    // Aer told the two apart were kept as visits.
    bool search = false;
    if (engines) {
      for (const TemplateURL* engine : engines->GetTemplateURLs()) {
        if (engine->IsSearchURL(page.url, engines->search_terms_data())) {
          search = true;
          break;
        }
      }
    }
    if (search) {
      continue;
    }
    std::string host(page.url.host());
    if (base::StartsWith(host, "www.")) {
      host = host.substr(4);
    }
    const auto known = std::ranges::find(sites, host, &Site::host);
    if (known == sites.end()) {
      // The pages come the most visited first, so the first of a site is the
      // one to ask the site's mark of.
      sites.push_back({host, page.url, page.score});
    } else {
      known->score += page.score;
    }
  }
  std::ranges::stable_sort(sites, std::ranges::greater(), &Site::score);
  // More than are shown: the person may have some left out.
  if (sites.size() > 20) {
    sites.resize(20);
  }
  favicon::FaviconService* const marks = FaviconServiceFactory::GetForProfile(
      profile, ServiceAccessType::EXPLICIT_ACCESS);
  const auto all = base::BarrierCallback<base::DictValue>(
      sites.size(),
      base::BindOnce(&ShellHandler::GotTopMarks, weak_.GetWeakPtr(), call));
  int place = 0;
  for (const Site& site : sites) {
    base::DictValue entry;
    entry.Set("place", place++);
    entry.Set("url", site.page.GetWithEmptyPath().spec());
    entry.Set("title", site.host);
    if (!marks) {
      all.Run(std::move(entry));
      continue;
    }
    // The largest it has, of any page of the site if not of this one.
    marks->GetRawFaviconForPageURL(
        site.page,
        {favicon_base::IconType::kFavicon, favicon_base::IconType::kTouchIcon,
         favicon_base::IconType::kTouchPrecomposedIcon,
         favicon_base::IconType::kWebManifestIcon},
        0, true,
        base::BindOnce(
            [](base::DictValue entry,
               base::RepeatingCallback<void(base::DictValue)> done,
               const favicon_base::FaviconRawBitmapResult& mark) {
              if (mark.is_valid()) {
                entry.Set("icon", "data:image/png;base64," +
                                      base::Base64Encode(*mark.bitmap_data));
              }
              done.Run(std::move(entry));
            },
            std::move(entry), all),
        &tracker_);
  }
}

void ShellHandler::GotTopMarks(int call, std::vector<base::DictValue> sites) {
  // They come back in the order their marks were found.
  std::ranges::sort(sites, {}, [](const base::DictValue& site) {
    return site.FindInt("place").value_or(0);
  });
  base::ListValue list;
  for (base::DictValue& site : sites) {
    site.Remove("place");
    list.Append(std::move(site));
  }
  Reply(call, base::Value(std::move(list)));
}

content::WebContents* ShellHandler::Peek() {
  ShellHost* const found = host();
  return found ? found->GetGlance() : nullptr;
}

ShellHost* ShellHandler::host() {
  return ShellHost::For(web_ui()->GetWebContents());
}

BrowserWindowInterface* ShellHandler::browser() {
  ShellHost* found = host();
  return found ? found->GetAerBrowser() : nullptr;
}

void ShellHandler::Emit(const std::string& channel, base::Value payload) {
  if (!IsJavascriptAllowed()) {
    return;
  }
  web_ui()->CallJavascriptFunctionUnsafe("aerBridge.emit", base::Value(channel),
                                         payload);
}

void ShellHandler::Reply(int call, base::Value value) {
  if (call <= 0 || !IsJavascriptAllowed()) {
    return;
  }
  web_ui()->CallJavascriptFunctionUnsafe("aerBridge.reply", base::Value(call),
                                         value);
}

void ShellHandler::OnMessage(const base::ListValue& args) {
  if (args.size() < 3 || !args[0].is_int() || !args[1].is_string() ||
      !args[2].is_string()) {
    return;
  }
  AllowJavascript();
  BrowserWindowInterface* window = browser();
  if (!window) {
    return;
  }
  if (!observing_) {
    observing_ = true;
    Handlers()[window] = this;
    window->GetTabStripModel()->AddObserver(this);
    EnsureAnchor();
    content::DownloadManager* const manager =
        window->GetProfile()->GetDownloadManager();
    downloads_.Observe(manager);
    // Some may be under way since before this shell came up.
    content::DownloadManager::DownloadVector items;
    manager->GetAllDownloads(&items);
    for (download::DownloadItem* const item : items) {
      if (item->GetState() == download::DownloadItem::IN_PROGRESS) {
        OnDownloadCreated(manager, item);
      }
    }
    actions_.Observe(
        extensions::ExtensionActionDispatcher::Get(window->GetProfile()));
    extensions_.Observe(
        extensions::ExtensionRegistry::Get(window->GetProfile()));
    ActionsChanged();
    blocker_ = base::CommandLine::ForCurrentProcess()
                   ->GetSwitchValuePath("aer-blocker")
                   .StripTrailingSeparators();
    if (!blocker_.empty()) {
      // Loaded the way an extension named on the command line is: one loaded
      // as a developer's would be switched off unless developer mode is on.
      const scoped_refptr<extensions::UnpackedInstaller> installer =
          extensions::UnpackedInstaller::Create(window->GetProfile());
      // Otherwise the whole browser would stand still behind a box that says so.
      installer->set_be_noisy_on_failure(false);
      std::string id;
      if (installer->LoadFromCommandLine(blocker_, &id, false)) {
        // Chromium keeps an extension out of private windows until it is let in.
        extensions::util::SetIsIncognitoEnabled(id, window->GetProfile(), true);
      } else {
        LOG(ERROR) << "Aer: the blocker did not load from " << blocker_;
      }
    }
    zoom_ = content::HostZoomMap::GetDefaultForBrowserContext(
                window->GetProfile())
                ->AddZoomLevelChangedCallback(base::BindRepeating(
                    &ShellHandler::ZoomChanged, base::Unretained(this)));
  }
  const int call = args[0].GetInt();
  std::optional<base::Value> payload =
      base::JSONReader::Read(args[2].GetString(), base::JSON_PARSE_RFC);
  bool later = false;
  const base::Value data = payload ? std::move(*payload) : base::Value();
  base::Value answer = Handle(args[1].GetString(), data, call, &later);
  if (!later) {
    Reply(call, std::move(answer));
  }
}

content::WebContents* ShellHandler::Find(const std::string& id) {
  auto it = tabs_.find(id);
  return it == tabs_.end() ? nullptr : it->second.get();
}

std::string ShellHandler::IdOf(content::WebContents* contents) {
  for (const auto& [id, held] : tabs_) {
    if (held == contents) {
      return id;
    }
  }
  return std::string();
}

void ShellHandler::Report(content::WebContents* contents) {
  const std::string id = IdOf(contents);
  if (id.empty()) {
    return;
  }
  // Where Chromium's own page for the tab stands says which engine draws it:
  // the tab may have come to the mark, or left it, by going back or on.
  content::NavigationController& behind = contents->GetController();
  content::NavigationEntry* const stands = behind.GetLastCommittedEntry();
  const GURL marked = stands ? MarkedBy(stands->GetURL()) : GURL();
  if (marked.is_valid()) {
    if (DrawnFor* const drawn = DrawnOf(contents)) {
      drawn->marked = true;
    } else {
      // Unless it stands there because it was only just taken back.
      const auto left = left_marks_.find(id);
      if ((left == left_marks_.end() ||
           left->second != stands->GetUniqueID()) &&
          Protect(id, marked)) {
        return;
      }
    }
  } else {
    left_marks_.erase(id);
    DrawnFor* const drawn = DrawnOf(contents);
    if (drawn && drawn->marked) {
      Unprotect(id);
      return;
    }
    // A tab that is found on a listed site, having come there before it was
    // one of the shell's and so before anybody could stop it, goes over now.
    if (!drawn && stands && HandsOver(contents, stands->GetURL()) &&
        Protect(id, stands->GetURL())) {
      return;
    }
  }
  base::DictValue report;
  report.Set("id", id);
  report.Set("target", TargetOf(contents));
  if (Protected* const page = PageOf(contents)) {
    const Protected::Seen seen = page->See();
    Remember(browser()->GetProfile(), DrawnOf(contents), seen);
    if (seen.url.SchemeIsHTTPOrHTTPS() &&
        DrawnOf(contents)->sized_for != seen.url.GetHost()) {
      SizeProtected(contents);
    }
    report.Set("url", seen.url.is_valid() ? seen.url.spec() : marked.spec());
    report.Set("title", seen.title);
    report.Set("favicon", DrawnOf(contents)->icon);
    report.Set("loading", seen.loading);
    report.Set("audible", seen.audible);
    report.Set("muted", seen.muted);
    // At either end of what that engine went through, the tab's history goes
    // on in Chromium's.
    report.Set("canGoBack", seen.can_go_back || behind.CanGoBack());
    report.Set("canGoForward", seen.can_go_forward || behind.CanGoForward());
    report.Set("protected", true);
    Emit("tab:update", base::Value(std::move(report)));
    return;
  }
  report.Set("url", Outward(contents->GetVisibleURL()));
  // The empty page behind a tab that was only just taken back has no name
  // worth showing: the tab keeps the one it had.
  report.Set("title", marked.is_valid()
                          ? std::string()
                          : base::UTF16ToUTF8(contents->GetTitle()));
  std::string favicon;
  if (content::NavigationEntry* entry =
          contents->GetController().GetLastCommittedEntry()) {
    // The shell's page may only load its own files, so the icon travels as
    // data, never as the site's address.
    const content::FaviconStatus& status = entry->GetFavicon();
    if (status.valid && !status.image.IsEmpty()) {
      // Keep the denser frame for favourites and high-DPI displays. A better
      // frame can arrive later at the same URL as the first one.
      const auto& frame =
          status.image.ToImageSkia()->GetRepresentationWithoutRescale(2.0f);
      const std::string key =
          base::NumberToString(frame.pixel_width()) + ":" + status.url.spec();
      auto kept = icons_.find(key);
      if (kept == icons_.end()) {
        std::string data;
        if (!frame.is_null() && frame.scale() > 1.0f) {
          if (auto png = gfx::PNGCodec::EncodeBGRASkBitmap(frame.GetBitmap(),
                                                          false)) {
            data = "data:image/png;base64," + base::Base64Encode(*png);
          }
        }
        if (data.empty()) {
          auto png = status.image.As1xPNGBytes();
          if (png && png->size()) {
            data = "data:image/png;base64," + base::Base64Encode(*png);
          }
        }
        if (icons_.size() > 400) {
          icons_.clear();
        }
        kept = icons_.emplace(key, std::move(data)).first;
      }
      favicon = kept->second;
    }
  }
  report.Set("favicon", favicon);
  report.Set("loading", contents->IsLoading());
  report.Set("audible", contents->IsCurrentlyAudible());
  report.Set("muted", contents->IsAudioMuted());
  report.Set("canGoBack", contents->GetController().CanGoBack());
  report.Set("canGoForward", contents->GetController().CanGoForward());
  report.Set("protected", false);
  Emit("tab:update", base::Value(std::move(report)));
}

base::Value ShellHandler::HistoryOf(const std::string& id) {
  content::WebContents* contents = Find(id);
  if (Protected* const page = PageOf(contents)) {
    return page->History();
  }
  if (!contents) {
    if (const base::DictValue* kept = stored_.FindDict(id)) {
      return base::Value(kept->Clone());
    }
    base::DictValue none;
    none.Set("entries", base::ListValue());
    none.Set("index", -1);
    return base::Value(std::move(none));
  }
  content::NavigationController& controller = contents->GetController();
  base::ListValue entries;
  for (int i = 0; i < controller.GetEntryCount(); ++i) {
    content::NavigationEntry* entry = controller.GetEntryAtIndex(i);
    base::DictValue item;
    const std::string address = Outward(entry->GetVirtualURL());
    const std::string title = base::UTF16ToUTF8(entry->GetTitle());
    item.Set("url", address);
    item.Set("title", title.empty() ? address : title);
    entries.Append(std::move(item));
  }
  base::DictValue history;
  history.Set("entries", std::move(entries));
  history.Set("index", controller.GetCurrentEntryIndex());
  return base::Value(std::move(history));
}

void ShellHandler::Load(const std::string& id,
                        const std::string* url,
                        int index,
                        ui::PageTransition how,
                        bool may_hand_over) {
  if (Find(id)) {
    return;
  }
  std::string address = url ? *url : std::string();
  if (address.empty()) {
    // A tab waking from sleep returns to where its saved history stood.
    if (const base::DictValue* kept = stored_.FindDict(id)) {
      const base::ListValue* entries = kept->FindList("entries");
      int at = index >= 0 ? index : kept->FindInt("index").value_or(-1);
      if (entries && at >= 0 && at < static_cast<int>(entries->size())) {
        if (const std::string* saved = (*entries)[at].GetDict().FindString("url")) {
          address = *saved;
        }
      }
    }
  }
  if (address.empty()) {
    address = "about:blank";
  }
  const GURL wanted = Inward(address);
  // Chromium never sets out for a site the other engine draws: its own page
  // for the tab goes straight to the mark.
  const bool over =
      may_hand_over && Listed(wanted) && !host()->GetCompanion();
  const GURL target = over ? MarkFor(wanted) : wanted;
  NavigateParams params(browser(), target, how);
  params.disposition = ui::mojom::WindowOpenDisposition::kNewBackgroundTab;
  // A tab of a space with its own logins is made in that space's storage,
  // and stays in it wherever it goes.
  auto space = partitions_.find(id);
  const bool apart =
      space != partitions_.end() && !target.SchemeIs("chrome");
  if (apart) {
    Profile* profile = browser()->GetProfile();
    content::WebContents::CreateParams create(
        profile,
        content::SiteInstance::CreateForFixedStoragePartition(
            profile, target,
            content::StoragePartitionConfig::Create(profile, "aerspace",
                                                    space->second, false)));
    create.initially_hidden = true;
    params.contents_to_insert = content::WebContents::Create(create);
  }
  creating_ = true;
  Navigate(&params);
  creating_ = false;
  if (params.navigated_or_inserted_contents) {
    Keep(id, params.navigated_or_inserted_contents.get());
    // Chromium makes it as large as the page in front, which has no size yet in
    // a window that is only just there. Laid out for no width at all, a page is
    // not what its site meant it to be.
    if (params.navigated_or_inserted_contents->GetContainerBounds().IsEmpty()) {
      params.navigated_or_inserted_contents->Resize(
          gfx::Rect(host()->GetPageBounds().size()));
    }
    if (apart) {
      // Navigate leaves a tab it was handed where it stands.
      content::NavigationController::LoadURLParams load(target);
      load.transition_type = how;
      params.navigated_or_inserted_contents->GetController().LoadURLWithParams(
          load);
    }
    if (over) {
      Protect(id, wanted, how);
    }
  }
}

void ShellHandler::Froze(int call,
                         const content::CopyFromSurfaceResult& result) {
  std::string image;
  if (result.has_value() && !result->bitmap.drawsNothing()) {
    std::optional<std::vector<uint8_t>> jpeg =
        gfx::JPEGCodec::Encode(result->bitmap, 92);
    if (jpeg) {
      image = "data:image/jpeg;base64," + base::Base64Encode(*jpeg);
    }
  }
  Reply(call, image.empty() ? base::Value() : base::Value(image));
}

void ShellHandler::GotPicture(int call, std::string picture) {
  Reply(call, picture.empty() ? base::Value() : base::Value(picture));
}

const std::string* ShellHandler::Listed(const GURL& url) const {
  if (!Protected::Possible() || !url.SchemeIsHTTPOrHTTPS()) {
    return nullptr;
  }
  const std::string host(url.host());
  for (const std::string& site : protected_sites_) {
    if (host == site || base::EndsWith(host, "." + site)) {
      return &site;
    }
  }
  return nullptr;
}

const std::string* ShellHandler::HandsOver(content::WebContents* contents,
                                           const GURL& url) {
  const std::string id = IdOf(contents);
  const std::string* const site = id.empty() ? nullptr : Listed(url);
  // A peek, and either of two pages side by side, are shown by views that
  // hold Chromium's pages only.
  if (!site || contents == host()->GetGlance() || host()->GetCompanion()) {
    return nullptr;
  }
  const auto taken = taken_back_.find(id);
  return taken != taken_back_.end() && taken->second == *site ? nullptr : site;
}

bool ShellHandler::ProtectInstead(content::WebContents* contents,
                                  const GURL& url,
                                  ui::PageTransition how) {
  const std::string id = IdOf(contents);
  if (!HandsOver(contents, url)) {
    return false;
  }
  // Not from within the navigation that asked: it is being told to stop.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&ShellHandler::ProtectUnlessDone,
                                weak_.GetWeakPtr(), id, url, how));
  return true;
}

void ShellHandler::ProtectUnlessDone(const std::string& id,
                                     const GURL& url,
                                     ui::PageTransition how) {
  if (!PageOf(Find(id))) {
    Protect(id, url, how);
  }
}

void ShellHandler::Listen(const std::string& id, Protected* page) {
  // A bound call that finds its handler gone answers nothing, and "false"
  // has to be said: so the answer is given by a call that needs no handler.
  page->Tell(base::BindRepeating(&ShellHandler::ProtectedChanged,
                                 weak_.GetWeakPtr(), id),
             base::BindRepeating(
                 [](base::WeakPtr<ShellHandler> self, const std::string& id,
                    const GURL& url, std::unique_ptr<Protected> made) {
                   return self && self->ProtectedOpened(id, url, std::move(made));
                 },
                 weak_.GetWeakPtr(), id),
             base::BindRepeating(&ShellHandler::ProtectedClosed,
                                 weak_.GetWeakPtr(), id),
             base::BindRepeating(&ShellHandler::ProtectedSaid,
                                 weak_.GetWeakPtr(), id));
  page->SetRadius(page_radius_);
  page->SetLook(look_);
}

void ShellHandler::ProtectedSaid(const std::string& id, base::Value said) {
  content::WebContents* const contents = Find(id);
  DrawnFor* const drawn = DrawnOf(contents);
  const base::DictValue* const words = said.GetIfDict();
  if (!drawn || !words) {
    return;
  }
  // The person sent a video back to its tab from the system's small window.
  // The tab comes to the front as it would at a press on its row, and the
  // window with it, since that small window floats over every program.
  if (words->FindBool("front").value_or(false)) {
    Emit("tab:select", base::Value(id));
    if (BrowserWindowInterface* const window = browser()) {
      if (ui::BaseWindow* const frame = window->GetWindow()) {
        if (frame->IsMinimized()) {
          frame->Restore();
        }
        frame->Activate();
      }
    }
    return;
  }
  if (const base::Value* const media = words->Find("media")) {
    drawn->media = media->Clone();
    MediaChanged(id);
  }
  // The site's mark, as a small picture, or word that it has none.
  if (const std::string* const icon = words->FindString("icon");
      icon && *icon != drawn->icon && icon->size() < 200000 &&
      (icon->empty() || base::StartsWith(*icon, "data:image/png;base64,"))) {
    drawn->icon = *icon;
    if (!icon->empty()) {
      const std::string* const from = words->FindString("from");
      KeepIcon(browser()->GetProfile(), drawn->page->See().url,
               from ? *from : std::string(), *icon);
    }
    Report(contents);
  }
}

// The engine does not say which of the places it shows. They are gone through
// in order, round and round, so it is counted here.
void ShellHandler::ProtectedFound(const std::string& id,
                                  const std::string& sought,
                                  bool forward,
                                  int often) {
  DrawnFor* const drawn = DrawnOf(Find(id));
  if (!drawn) {
    return;
  }
  if (!often) {
    drawn->found_at = 0;
  } else if (drawn->sought != sought || !drawn->found_at) {
    drawn->found_at = 1;
  } else {
    drawn->found_at =
        (drawn->found_at - 1 + (forward ? 1 : often - 1)) % often + 1;
  }
  drawn->sought = sought;
  base::DictValue result;
  result.Set("id", id);
  result.Set("matches", often);
  result.Set("active", drawn->found_at);
  Emit("find:result", base::Value(std::move(result)));
}

// A page of the other engine's is drawn as large as its site is kept in
// Chromium's own book of that, which outlasts the run.
void ShellHandler::SizeProtected(content::WebContents* contents) {
  DrawnFor* const drawn = DrawnOf(contents);
  const GURL at = drawn ? drawn->page->See().url : GURL();
  if (!at.SchemeIsHTTPOrHTTPS()) {
    return;
  }
  drawn->sized_for = at.GetHost();
  drawn->page->SetZoom(blink::ZoomLevelToZoomFactor(
      content::HostZoomMap::GetDefaultForBrowserContext(
          browser()->GetProfile())
          ->GetZoomLevelForHostAndScheme(at.GetScheme(), at.GetHost())));
}

bool ShellHandler::ZoomFront(int way) {
  BrowserWindowInterface* const window = browser();
  content::WebContents* const front =
      window ? window->GetTabStripModel()->GetActiveWebContents() : nullptr;
  DrawnFor* const drawn = DrawnOf(front);
  const GURL at = drawn ? drawn->page->See().url : GURL();
  if (!at.SchemeIsHTTPOrHTTPS()) {
    return false;
  }
  content::HostZoomMap* const sizes =
      content::HostZoomMap::GetDefaultForBrowserContext(window->GetProfile());
  const double now =
      sizes->GetZoomLevelForHostAndScheme(at.GetScheme(), at.GetHost());
  double next = 0;
  if (way) {
    // The steps Chromium takes, with the size it has now among them.
    const std::vector<double> steps = zoom::PageZoom::PresetZoomLevels(now);
    next = now;
    for (size_t i = 0; i < steps.size(); ++i) {
      if (blink::ZoomValuesEqual(steps[i], now)) {
        const size_t to = way > 0 ? i + 1 : i - 1;
        next = to < steps.size() ? steps[to] : now;
        break;
      }
    }
  }
  sizes->SetZoomLevelForHost(at.GetHost(), next);
  // Told here: the change is not always one, and then nobody else says it.
  SizeProtected(front);
  Emit("note",
       base::Value(base::NumberToString(static_cast<int>(
                       blink::ZoomLevelToZoomFactor(next) * 100 + 0.5)) +
                   "%"));
  return true;
}

// What the program in the page could not do from where it stands, it gave
// back as a few words for the page's own side, where the site's player is.
void ShellHandler::ProtectedActed(const std::string& id, base::Value said) {
  Protected* const page = PageOf(Find(id));
  if (page && said.is_string() && !said.GetString().empty()) {
    page->RunWherePosted(said.GetString(), false, base::DoNothing());
  }
}

bool ShellHandler::Protect(const std::string& id,
                           const GURL& url,
                           ui::PageTransition how) {
  content::WebContents* const contents = Find(id);
  if (!contents || !Protected::Possible() || !url.SchemeIsHTTPOrHTTPS() ||
      contents == host()->GetGlance() || host()->GetCompanion()) {
    return false;
  }
  DrawnFor* drawn = DrawnOf(contents);
  if (!drawn) {
    auto made = std::make_unique<DrawnFor>();
    const auto space = partitions_.find(id);
    made->page = Protected::Make(
        browser()->GetProfile()->GetPath(),
        space == partitions_.end() ? std::string() : space->second,
        PageProgram());
    drawn = made.get();
    contents->SetUserData(kDrawnKey, std::move(made));
    Listen(id, drawn->page.get());
    // Whatever Chromium's page was playing is no longer this tab's.
    MediaChanged(id);
  }
  drawn->how = how;
  drawn->page->Load(url);
  taken_back_.erase(id);
  // Chromium's own page for the tab goes to the mark, unless it stands there.
  content::NavigationController& behind = contents->GetController();
  content::NavigationEntry* const stands =
      behind.GetPendingEntry() ? behind.GetPendingEntry()
                               : behind.GetLastCommittedEntry();
  const bool typing = contents->GetRenderWidgetHostView() &&
                      contents->GetRenderWidgetHostView()->HasFocus();
  if (!stands || !MarkedBy(stands->GetURL()).is_valid()) {
    behind.LoadURL(MarkFor(url), content::Referrer(),
                   ui::PAGE_TRANSITION_AUTO_TOPLEVEL, std::string());
  }
  ShowFront();
  // The keyboard goes with the page, if the page had it.
  if (shown_ == id && typing) {
    drawn->page->Focus();
  }
  Report(contents);
  return true;
}

void ShellHandler::Unprotect(const std::string& id) {
  content::WebContents* const contents = Find(id);
  if (!DrawnOf(contents)) {
    return;
  }
  const bool front = shown_ == id;
  if (front) {
    shown_.clear();
    host()->SetProtected(gfx::NativeView());
  }
  // Chromium's page may still stand at the mark, when the tab is taken back
  // by the person's word and not by its going elsewhere. That is not to be
  // read as coming to it.
  if (content::NavigationEntry* const stands =
          contents->GetController().GetLastCommittedEntry();
      stands && MarkedBy(stands->GetURL()).is_valid()) {
    left_marks_[id] = stands->GetUniqueID();
  }
  contents->RemoveUserData(kDrawnKey);
  if (front) {
    contents->Focus();
  }
  MediaChanged(id);
  Report(contents);
}

void ShellHandler::GiveBack(const std::string& id) {
  content::WebContents* const contents = Find(id);
  Protected* const page = PageOf(contents);
  if (!page) {
    return;
  }
  const GURL at = page->See().url;
  Unprotect(id);
  if (at.is_valid()) {
    contents->GetController().LoadURL(at, content::Referrer(),
                                      ui::PAGE_TRANSITION_LINK, std::string());
  }
}

void ShellHandler::Reconsider() {
  std::vector<std::string> open;
  for (const auto& [id, contents] : tabs_) {
    open.push_back(id);
  }
  for (const std::string& id : open) {
    content::WebContents* const contents = Find(id);
    if (!contents) {
      continue;
    }
    if (DrawnFor* const drawn = DrawnOf(contents)) {
      const GURL at = drawn->page->See().url;
      if (!drawn->by_hand && at.is_valid() && !Listed(at)) {
        GiveBack(id);
      }
    } else if (HandsOver(contents, contents->GetLastCommittedURL())) {
      Protect(id, contents->GetLastCommittedURL());
    }
  }
}

// Back or on in the tab's own history, out of what the other engine went
// through. That history is Chromium's, and is gone through from the mark the
// tab was handed over at. Chromium's page may still be on its way there, when
// the person is quick: then it is waited for, or the step would be taken from
// where the page stood before.
void ShellHandler::LeaveProtected(const std::string& id,
                                  bool forward,
                                  int tries) {
  content::WebContents* const contents = Find(id);
  DrawnFor* const drawn = DrawnOf(contents);
  if (!drawn) {
    return;
  }
  content::NavigationController& behind = contents->GetController();
  if (!drawn->marked || behind.GetPendingEntry()) {
    if (tries > 0) {
      base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
          FROM_HERE,
          base::BindOnce(&ShellHandler::LeaveProtected, weak_.GetWeakPtr(), id,
                         forward, tries - 1),
          base::Milliseconds(100));
    }
    return;
  }
  if (forward && behind.CanGoForward()) {
    behind.GoForward();
  } else if (!forward && behind.CanGoBack()) {
    behind.GoBack();
  }
}

void ShellHandler::ReconsiderSoon() {
  // Soon and not now: what stops being a peek is often closed in the same
  // breath, and is not worth a page of the other engine's first.
  base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
      FROM_HERE,
      base::BindOnce(&ShellHandler::Reconsider, weak_.GetWeakPtr()),
      base::Milliseconds(300));
}

void ShellHandler::ProtectedChanged(const std::string& id) {
  if (content::WebContents* const contents = Find(id)) {
    Report(contents);
  }
}

// The page asked for a window of its own: it gets a tab, of which the shell
// hears as of any tab a page opens. A link that was followed comes with no
// page, and its tab is like any other. A window the page's own program opened
// comes with the page the engine made for it, tied to the one that asked: its
// tab stands at the mark from the start, with that page in its place.
bool ShellHandler::ProtectedOpened(const std::string& id,
                                   const GURL& url,
                                   std::unique_ptr<Protected> made) {
  BrowserWindowInterface* const window = browser();
  if (!window || (!made && !url.SchemeIsHTTPOrHTTPS())) {
    return false;
  }
  // One that opens with nothing in it is written into by the page that asked.
  const GURL address = url.SchemeIsHTTPOrHTTPS() ? url : GURL("about:blank");
  NavigateParams params(window, made ? MarkFor(address) : address,
                        ui::PAGE_TRANSITION_LINK);
  // In front, unless the page that asked is itself out of sight: what an
  // agent presses there is not to take the person's place.
  params.disposition =
      window->GetTabStripModel()->GetActiveWebContents() == Find(id)
          ? ui::mojom::WindowOpenDisposition::kNewForegroundTab
          : ui::mojom::WindowOpenDisposition::kNewBackgroundTab;
  Navigate(&params);
  if (!made) {
    return true;
  }
  content::WebContents* const tab = params.navigated_or_inserted_contents.get();
  const std::string tab_id = tab ? IdOf(tab) : std::string();
  if (tab_id.empty()) {
    return false;
  }
  auto drawn = std::make_unique<DrawnFor>();
  drawn->page = std::move(made);
  Protected* const page = drawn->page.get();
  tab->SetUserData(kDrawnKey, std::move(drawn));
  Listen(tab_id, page);
  MediaChanged(tab_id);
  ShowFront();
  Report(tab);
  return true;
}

// The page asked to be closed, as a window that a page opened may: its tab
// goes, and the shell hears of that as of any tab that closes. Not from
// within the page's own call, which this would pull away under it.
void ShellHandler::ProtectedClosed(const std::string& id) {
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(
                     [](base::WeakPtr<ShellHandler> self, const std::string& id) {
                       content::WebContents* const tab =
                           self ? self->Find(id) : nullptr;
                       BrowserWindowInterface* const window =
                           tab ? self->browser() : nullptr;
                       if (!window) {
                         return;
                       }
                       TabStripModel* const strip = window->GetTabStripModel();
                       const int at = strip->GetIndexOfWebContents(tab);
                       if (at != TabStripModel::kNoTab) {
                         strip->CloseWebContentsAt(at, TabCloseTypes::CLOSE_NONE);
                       }
                     },
                     weak_.GetWeakPtr(), id));
}

void ShellHandler::ShowFront() {
  ShellHost* const window = host();
  BrowserWindowInterface* const where = browser();
  if (!window || !where) {
    return;
  }
  content::WebContents* const front =
      where->GetTabStripModel()->GetActiveWebContents();
  Protected* const page = PageOf(front);
  shown_ = page ? IdOf(front) : std::string();
  window->SetProtected(shown_.empty() ? gfx::NativeView() : page->View());
}

base::Value ShellHandler::Handle(const std::string& channel,
                                 const base::Value& payload,
                                 int call,
                                 bool* later) {
  BrowserWindowInterface* window = browser();
  TabStripModel* strip = window->GetTabStripModel();
  const base::DictValue* dict = payload.GetIfDict();
  auto text = [&](const char* key) -> std::string {
    const std::string* found = dict ? dict->FindString(key) : nullptr;
    return found ? *found : std::string();
  };

  if (channel == "engine:can") {
    // What the host, which is updated more often than this, may count on.
    // "reload": the shell's page can be loaded anew, and has its tabs again.
    base::ListValue can;
    can.Append("reload");
    // "protected": a tab's page can be drawn by the computer's own engine.
    // "driven": and something other than a person can work in such a page.
    if (Protected::Possible()) {
      can.Append("protected");
      can.Append("driven");
    }
    return base::Value(std::move(can));
  }

  if (channel == "session:load") {
    *later = true;
    // The tabs a shell had whose page has gone, or was loaded anew, are this
    // one's from the start.
    std::vector<base::WeakPtr<content::WebContents>> before;
    content::WebContents* const active = strip->GetActiveWebContents();
    const base::WeakPtr<content::WebContents> front =
        active ? active->GetWeakPtr() : nullptr;
    for (int i = 0; i < strip->count(); ++i) {
      content::WebContents* const contents = strip->GetWebContentsAt(i);
      const std::string id = KnownAs(contents);
      if (!id.empty() && !Find(id)) {
        Keep(id, contents);
        before.push_back(contents->GetWeakPtr());
      }
    }
    if (!before.empty()) {
      // How it had them laid out went with it.
      host()->SetCompanion(nullptr, gfx::Rect());
      host()->SetGlance(nullptr, gfx::Rect());
      ShowFront();
    }
    base::ThreadPool::PostTaskAndReplyWithResult(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
        base::BindOnce(&ReadSession, SessionFile(window->GetProfile())),
        base::BindOnce(
            [](base::WeakPtr<ShellHandler> self, int call,
               std::vector<base::WeakPtr<content::WebContents>> before,
               base::WeakPtr<content::WebContents> front, base::Value data) {
              if (!self) {
                return;
              }
              if (data.is_dict()) {
                if (base::DictValue* histories =
                        data.GetDict().FindDict("histories")) {
                  self->stored_ = histories->Clone();
                }
              }
              self->Reply(call, std::move(data));
              // It has them in its list by now, and hears that they are awake,
              // and what they have been waiting to have answered.
              for (const auto& contents : before) {
                if (!contents || !self->Holds(contents.get())) {
                  continue;
                }
                self->TellAdopted(contents.get(),
                                  contents.get() == front.get());
                for (const auto& [ask, question] : Questions()) {
                  if (question.page.get() == contents.get()) {
                    self->Ask(ask);
                  }
                }
              }
            },
            weak_.GetWeakPtr(), call, std::move(before), front));
    // Whatever else the window has from before the shell was up: a blank start
    // page goes, a real address becomes a tab of the shell's.
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE,
        base::BindOnce(
            [](base::WeakPtr<ShellHandler> self,
               base::WeakPtr<content::WebContents> front) {
              if (!self || !self->browser()) {
                return;
              }
              TabStripModel* strip = self->browser()->GetTabStripModel();
              std::vector<content::WebContents*> there;
              for (int i = 0; i < strip->count(); ++i) {
                there.push_back(strip->GetWebContentsAt(i));
              }
              for (content::WebContents* const contents : there) {
                if (contents == self->anchor_ || self->Holds(contents)) {
                  continue;
                }
                const GURL url = contents->GetVisibleURL();
                if (url.is_empty() || url.IsAboutBlank() ||
                    search::IsNTPOrRelatedURL(url,
                                              self->browser()->GetProfile()) ||
                    url.SchemeIs("chrome")) {
                  strip->CloseWebContentsAt(
                      strip->GetIndexOfWebContents(contents),
                      TabCloseTypes::CLOSE_NONE);
                  continue;
                }
                self->Keep(NewId(), contents);
                self->TellAdopted(contents, contents == front.get());
              }
            },
            weak_.GetWeakPtr(), front),
        base::Milliseconds(700));
    return base::Value();
  }

  if (channel == "session:save") {
    if (!dict) {
      LOG(ERROR) << "Aer: a session save arrived that could not be read";
      return base::Value();
    }
    base::DictValue data = dict->Clone();
    base::DictValue histories;
    if (const base::ListValue* tabs = dict->FindList("tabs")) {
      for (const base::Value& tab : *tabs) {
        const std::string* id =
            tab.is_dict() ? tab.GetDict().FindString("id") : nullptr;
        if (!id) {
          continue;
        }
        base::Value history = HistoryOf(*id);
        base::DictValue& h = history.GetDict();
        base::ListValue* entries = h.FindList("entries");
        if (!entries || entries->empty()) {
          continue;
        }
        const int size = static_cast<int>(entries->size());
        const int at = h.FindInt("index").value_or(size - 1);
        const int from = std::max(0, std::min(at, size - kSavedEntries));
        base::ListValue kept;
        for (int i = from; i < std::min(size, from + kSavedEntries); ++i) {
          kept.Append((*entries)[i].Clone());
        }
        base::DictValue saved;
        saved.Set("entries", std::move(kept));
        saved.Set("index", at - from);
        histories.Set(*id, std::move(saved));
      }
    }
    data.Set("histories", std::move(histories));
    std::optional<std::string> json = base::WriteJson(data);
    if (json) {
      // One at a time and in order, so an older save never lands on a newer.
      if (!writer_) {
        writer_ = base::ThreadPool::CreateSequencedTaskRunner(
            {base::MayBlock(), base::TaskPriority::USER_VISIBLE,
             base::TaskShutdownBehavior::BLOCK_SHUTDOWN});
      }
      writer_->PostTask(
          FROM_HERE,
          base::BindOnce(&WriteSession, SessionFile(window->GetProfile()),
                         std::move(*json)));
    } else {
      LOG(ERROR) << "Aer: the session could not be written as JSON";
    }
    return base::Value();
  }

  if (channel == "tab:load") {
    const std::string* url = dict ? dict->FindString("url") : nullptr;
    // A page a link led to was not asked for by name, and does not count
    // towards the sites gone to most.
    const bool link = dict && dict->FindBool("link").value_or(false);
    // Which engine draws it is the list's to say, unless the shell says: yes
    // for a tab the person gave to the computer's own engine, whatever its
    // site, and no for one that is to float as a peek.
    const std::optional<bool> said =
        dict ? dict->FindBool("protected") : std::nullopt;
    Load(text("id"), url, -1,
         link ? ui::PAGE_TRANSITION_LINK : ui::PAGE_TRANSITION_TYPED,
         said.value_or(true));
    if (said.value_or(false)) {
      content::WebContents* const made = Find(text("id"));
      if (made && Protect(text("id"), made->GetVisibleURL())) {
        DrawnOf(made)->by_hand = true;
      }
    }
    return base::Value();
  }

  if (channel == "tab:activate") {
    content::WebContents* contents =
        payload.is_string() ? Find(payload.GetString()) : nullptr;
    host()->SetPageHidden(!contents);
    // With no tab of the shell's to show, the window's own blank tab is the
    // active one, out of sight.
    EnsureAnchor();
    const int index =
        strip->GetIndexOfWebContents(contents ? contents : anchor_.get());
    if (index != TabStripModel::kNoTab && index != strip->active_index()) {
      creating_ = true;
      strip->ActivateTabAt(index);
      creating_ = false;
    }
    ShowFront();
    if (contents) {
      Report(contents);
      if (Protected* const page = PageOf(contents)) {
        page->Focus();
      } else {
        contents->Focus();
      }
    }
    return base::Value();
  }

  if (channel == "tab:close") {
    const std::string id = text("id");
    content::WebContents* contents = Find(id);
    if (dict && dict->FindBool("keepHistory").value_or(false)) {
      stored_.Set(id, HistoryOf(id));
    } else {
      stored_.Remove(id);
    }
    if (contents) {
      if (host()->GetCompanion() == contents) {
        host()->SetCompanion(nullptr, gfx::Rect());
      }
      if (host()->GetGlance() == contents) {
        host()->SetGlance(nullptr, gfx::Rect());
      }
      Drop(id);
      const int index = strip->GetIndexOfWebContents(contents);
      if (index != TabStripModel::kNoTab) {
        // Which tab is shown next is the shell's choice. Until it says, the
        // window's blank tab stands in: left to itself Chromium could pick a
        // tab that is already on show beside this one, and a tab cannot be
        // shown in two places.
        creating_ = true;
        EnsureAnchor();
        const int blank = strip->GetIndexOfWebContents(anchor_.get());
        if (index == strip->active_index() && blank != TabStripModel::kNoTab) {
          strip->ActivateTabAt(blank);
        }
        strip->CloseWebContentsAt(strip->GetIndexOfWebContents(contents),
                                  TabCloseTypes::CLOSE_NONE);
        creating_ = false;
      }
    }
    return base::Value();
  }

  if (channel == "tab:navigate") {
    const std::string id = text("id");
    std::string input = text("input");
    GURL target;
    // An address that was written is a visit to its site. Words that were
    // searched for are a visit to no site, as Chromium itself has it.
    ui::PageTransition how = ui::PAGE_TRANSITION_TYPED;
    if (base::StartsWith(input, "aer://")) {
      target = Inward(input);
    } else {
      AutocompleteMatch match;
      AutocompleteClassifierFactory::GetForProfile(window->GetProfile())
          ->Classify(base::UTF8ToUTF16(input), false, false,
                     metrics::OmniboxEventProto::INVALID_SPEC, &match, nullptr);
      target = match.destination_url;
      if (AutocompleteMatch::IsSearchType(match.type)) {
        how = ui::PAGE_TRANSITION_GENERATED;
      }
    }
    if (!target.is_valid()) {
      return base::Value();
    }
    if (content::WebContents* contents = Find(id)) {
      if (Protected* const page = PageOf(contents)) {
        // On to another site that engine draws, the tab stays with it. Any
        // other is Chromium's again.
        if (Listed(target)) {
          DrawnOf(contents)->how = how;
          page->Load(target);
          page->Focus();
          return base::Value();
        }
        Unprotect(id);
      }
      content::NavigationController::LoadURLParams load(target);
      load.transition_type = how;
      contents->GetController().LoadURLWithParams(load);
      contents->Focus();
    } else {
      const std::string address = target.spec();
      Load(id, &address, -1, how);
    }
    return base::Value();
  }

  if (channel == "tab:command") {
    content::WebContents* contents = Find(text("id"));
    const std::string command = text("command");
    if (!contents) {
      return base::Value();
    }
    content::NavigationController& controller = contents->GetController();
    if (Protected* const page = PageOf(contents)) {
      const Protected::Seen seen = page->See();
      // At either end of what that engine went through, the tab's history
      // goes on in Chromium's.
      if (command == "back" && !seen.can_go_back) {
        LeaveProtected(text("id"), false, 30);
      } else if (command == "forward" && !seen.can_go_forward) {
        LeaveProtected(text("id"), true, 30);
      } else {
        page->Command(command);
      }
      return base::Value();
    }
    if (command == "back" && controller.CanGoBack()) {
      controller.GoBack();
    } else if (command == "forward" && controller.CanGoForward()) {
      controller.GoForward();
    } else if (command == "reload") {
      controller.Reload(content::ReloadType::NORMAL, true);
    } else if (command == "toggle-mute") {
      contents->SetAudioMuted(!contents->IsAudioMuted());
      Report(contents);
    } else if (command == "copy") {
      contents->Copy();
    } else if (command == "cut") {
      contents->Cut();
    } else if (command == "paste") {
      contents->Paste();
    } else if (command == "select-all") {
      contents->SelectAll();
    } else if (command == "copy-image") {
      contents->GetPrimaryMainFrame()->CopyImageAt(menu_point_.x(),
                                                   menu_point_.y());
    } else if (command == "inspect") {
      DevToolsWindow::InspectElement(contents->GetPrimaryMainFrame(),
                                     menu_point_.x(), menu_point_.y());
    }
    return base::Value();
  }

  if (channel == "media:list") {
    for (const auto& [id, media] : media_) {
      MediaChanged(id);
    }
    return base::Value();
  }

  if (channel == "media:act" && dict) {
    if (Protected* const page = PageOf(Find(text("id")))) {
      // Aer's program in the page does it, where something plays.
      const std::optional<double> seconds = dict->FindDouble("seconds");
      page->RunWherePosted(
          "return globalThis.aerAct ? aerAct(" +
              base::WriteJson(base::Value(text("action"))).value_or("\"\"") +
              ", " + (seconds ? base::NumberToString(*seconds) : "undefined") +
              ") : null",
          true,
          base::BindOnce(&ShellHandler::ProtectedActed, weak_.GetWeakPtr(),
                         text("id")));
      return base::Value();
    }
    auto playing = media_.find(text("id"));
    if (playing != media_.end()) {
      playing->second->Act(text("action"), dict->FindDouble("seconds"));
    }
    return base::Value();
  }

  if (channel == "tab:history") {
    return payload.is_string() ? HistoryOf(payload.GetString()) : base::Value();
  }

  if (channel == "tab:go-to-index") {
    const std::string id = text("id");
    const int index = dict ? dict->FindInt("index").value_or(-1) : -1;
    if (content::WebContents* contents = Find(id)) {
      if (Protected* const page = PageOf(contents)) {
        page->GoToIndex(index);
        return base::Value();
      }
      if (index >= 0 && index < contents->GetController().GetEntryCount()) {
        contents->GetController().GoToIndex(index);
      }
    } else {
      Load(id, nullptr, index);
    }
    return base::Value();
  }

  if (channel == "page:bounds") {
    if (dict) {
      host()->SetPageBounds(
          gfx::Rect(static_cast<int>(dict->FindDouble("x").value_or(0) + 0.5),
                    static_cast<int>(dict->FindDouble("y").value_or(0) + 0.5),
                    static_cast<int>(dict->FindDouble("width").value_or(0) + 0.5),
                    static_cast<int>(dict->FindDouble("height").value_or(0) + 0.5)));
    }
    return base::Value();
  }

  if (channel == "permission:answer" && dict) {
    auto found = Questions().find(text("ask"));
    if (found != Questions().end()) {
      base::OnceCallback<void(bool)> answer = std::move(found->second.answer);
      Questions().erase(found);
      std::move(answer).Run(dict->FindBool("ok").value_or(false));
    }
    return base::Value();
  }

  if (channel == "tabs:pinned" && payload.is_list()) {
    pinned_.clear();
    for (const base::Value& id : payload.GetList()) {
      if (id.is_string()) {
        pinned_.insert(id.GetString());
      }
    }
    return base::Value();
  }

  if (channel == "settings:set" && dict) {
    peeks_ = dict->FindBool("glance").value_or(true);
    blocking_ = dict->FindBool("block").value_or(true);
    // The sites whose pages the computer's own engine draws. A shell from
    // before there was such a thing names none.
    std::vector<std::string> named;
    if (const base::ListValue* sites = dict->FindList("protected")) {
      for (const base::Value& site : *sites) {
        if (site.is_string() && !site.GetString().empty()) {
          named.push_back(base::ToLowerASCII(site.GetString()));
        }
      }
    }
    if (named != protected_sites_) {
      protected_sites_ = std::move(named);
      // The tabs that are open follow the list at once, either way.
      Reconsider();
    }
    ApplyBlocking();
    if (const std::string* side = dict->FindString("side")) {
      host()->SetSidebarRight(*side == "right");
    }
    if (const std::string* search = dict->FindString("search")) {
      SearchWith(*search, true);
    }
    return base::Value();
  }

  // Where each site's video and small pages last floated.
  if (channel == "floating:set" && payload.is_list()) {
    SetFloatingPlaces(payload.GetList());
    return base::Value();
  }

  if (channel == "page:glance") {
    content::WebContents* peek = dict ? Find(text("id")) : nullptr;
    const base::DictValue* box = dict ? dict->FindDict("bounds") : nullptr;
    if (!peek || !box || peek == strip->GetActiveWebContents()) {
      host()->SetGlance(nullptr, gfx::Rect());
      // What was a peek may be a tab now, and go over if its site says so.
      ReconsiderSoon();
      return base::Value();
    }
    host()->SetGlance(
        peek,
        gfx::Rect(static_cast<int>(box->FindDouble("x").value_or(0) + 0.5),
                  static_cast<int>(box->FindDouble("y").value_or(0) + 0.5),
                  static_cast<int>(box->FindDouble("width").value_or(0) + 0.5),
                  static_cast<int>(box->FindDouble("height").value_or(0) + 0.5)));
    // The view a peek floats in holds a page of Chromium's and no other.
    GiveBack(text("id"));
    return base::Value();
  }

  if (channel == "page:companion") {
    content::WebContents* beside = dict ? Find(text("id")) : nullptr;
    const base::DictValue* box = dict ? dict->FindDict("bounds") : nullptr;
    // The active tab already has its place; it cannot also be the second.
    if (!beside || !box || beside == strip->GetActiveWebContents()) {
      const bool were_two = host()->GetCompanion() != nullptr;
      host()->SetCompanion(nullptr, gfx::Rect());
      if (were_two) {
        ReconsiderSoon();
      }
      return base::Value();
    }
    host()->SetCompanion(
        beside,
        gfx::Rect(static_cast<int>(box->FindDouble("x").value_or(0) + 0.5),
                  static_cast<int>(box->FindDouble("y").value_or(0) + 0.5),
                  static_cast<int>(box->FindDouble("width").value_or(0) + 0.5),
                  static_cast<int>(box->FindDouble("height").value_or(0) + 0.5)));
    // Two pages side by side are both Chromium's: either may come to stand
    // in the view that holds the second, which holds no other engine's.
    GiveBack(text("id"));
    GiveBack(IdOf(strip->GetActiveWebContents()));
    return base::Value();
  }

  // The second is for the page beside the one in front.
  if (channel == "page:freeze" || channel == "page:freeze-beside") {
    const bool front = channel == "page:freeze";
    content::WebContents* contents =
        front ? strip->GetActiveWebContents() : host()->GetCompanion();
    content::RenderWidgetHostView* view =
        contents ? contents->GetRenderWidgetHostView() : nullptr;
    if (front) {
      web_ui()->GetWebContents()->Focus();
      if (Protected* const page = PageOf(contents)) {
        *later = true;
        page->Picture(false, base::BindOnce(&ShellHandler::GotPicture,
                                            weak_.GetWeakPtr(), call));
        return base::Value();
      }
    }
    if (!view) {
      return base::Value();
    }
    *later = true;
    view->CopyFromSurface(gfx::Rect(), gfx::Size(), base::Milliseconds(400),
                          base::BindOnce(&ShellHandler::Froze,
                                         weak_.GetWeakPtr(), call));
    return base::Value();
  }

  if (channel == "keyboard") {
    // Whether it is the shell's now, or that of the page in front.
    content::WebContents* const page = strip->GetActiveWebContents();
    const bool shells = payload.GetIfBool().value_or(true) || !page;
    if (Protected* const drawn = shells ? nullptr : PageOf(page)) {
      drawn->Focus();
      return base::Value();
    }
    (shells ? web_ui()->GetWebContents() : page)->Focus();
    return base::Value();
  }

  if (channel == "page:hide") {
    host()->SetPageHidden(true);
    return base::Value();
  }

  if (channel == "page:thaw") {
    // With no tab of the shell's in front, the window's own blank tab is the
    // active one. It stays out of sight: the shell draws what is there.
    content::WebContents* const contents = strip->GetActiveWebContents();
    if (contents && !IdOf(contents).empty()) {
      host()->SetPageHidden(false);
      if (Protected* const page = PageOf(contents)) {
        page->Focus();
      } else {
        contents->Focus();
      }
    }
    return base::Value();
  }

  // The person's own word on which engine draws a tab: the computer's, for a
  // site that is not on the list, or Chromium's after all for one that is.
  if (channel == "tab:protect" && dict) {
    const std::string id = text("id");
    content::WebContents* const contents = Find(id);
    if (!contents) {
      return base::Value(false);
    }
    if (dict->FindBool("on").value_or(true)) {
      // Where it stands, or is on its way to; or where the shell says.
      GURL at = contents->GetVisibleURL();
      if (const GURL marked = MarkedBy(at); marked.is_valid()) {
        at = marked;
      }
      const std::string asked = text("url");
      const bool done = Protect(id, asked.empty() ? at : GURL(asked));
      if (DrawnFor* const drawn = done ? DrawnOf(contents) : nullptr) {
        drawn->by_hand = true;
      }
      return base::Value(done);
    }
    if (Protected* const page = PageOf(contents)) {
      // While it stays on that site, the tab stays Chromium's.
      if (const std::string* const site = Listed(page->See().url)) {
        taken_back_[id] = *site;
      }
      GiveBack(id);
    }
    return base::Value(true);
  }

  // The program that goes into every page that engine draws.
  if (channel == "protected:program" && payload.is_string()) {
    if (PageProgram() != payload.GetString()) {
      PageProgram() = payload.GetString();
      for (const auto& [id, contents] : tabs_) {
        if (Protected* const page = PageOf(contents)) {
          page->Install(PageProgram());
        }
      }
    }
    return base::Value();
  }

  // A small program run in a page that engine draws, for the cards and the
  // sites' own frontends, which reach Chromium's pages another way.
  if (channel == "protected:run" && dict) {
    Protected* const page = PageOf(Find(text("id")));
    if (!page) {
      return base::Value();
    }
    *later = true;
    // `telling` is for whoever needs to know why nothing came of it.
    if (dict->FindBool("telling").value_or(false)) {
      page->Ask(text("script"), dict->FindBool("apart").value_or(false),
                base::BindOnce(&ShellHandler::Reply, weak_.GetWeakPtr(), call));
    } else {
      page->Run(text("script"), dict->FindBool("apart").value_or(false),
                base::BindOnce(&ShellHandler::Reply, weak_.GetWeakPtr(), call));
    }
    return base::Value();
  }

  // What something other than a person does in a page that engine draws, as
  // an agent in a tab of its own: the host's tools for it reach Chromium's
  // pages another way. Answered with whether it could be done.
  if (channel == "protected:drive" && dict) {
    content::WebContents* const contents = Find(text("id"));
    DrawnFor* const drawn = DrawnOf(contents);
    if (!drawn) {
      return base::Value(false);
    }
    Protected* const page = drawn->page.get();
    const std::string what = text("what");
    if (what == "attend") {
      // Out of sight it stands as large as it would in front.
      page->Attend(dict->FindBool("on").value_or(false),
                   host()->GetPageBounds().size());
    } else if (what == "driven") {
      page->SetDriven(dict->FindBool("on").value_or(false));
    } else if (what == "press") {
      page->Press(dict->FindDouble("x").value_or(0),
                  dict->FindDouble("y").value_or(0),
                  dict->FindInt("clicks").value_or(1));
    } else if (what == "key") {
      page->Key(dict->FindInt("code").value_or(0), text("types"),
                text("plain"), dict->FindInt("held").value_or(0));
    } else if (what == "type") {
      page->Type(text("text"));
    } else if (what == "load") {
      // Wherever it leads, the tab stays with that engine: it was not the
      // person who wrote the address. Nor is it a visit of theirs.
      const GURL to(text("url"));
      if (!to.SchemeIsHTTPOrHTTPS()) {
        return base::Value(false);
      }
      drawn->how = ui::PAGE_TRANSITION_LINK;
      page->Load(to);
    } else if (what == "picture") {
      *later = true;
      page->Picture(true, base::BindOnce(&ShellHandler::GotPicture,
                                         weak_.GetWeakPtr(), call));
      return base::Value();
    } else {
      return base::Value(false);
    }
    return base::Value(true);
  }

  if (channel == "window:control" && payload.is_string()) {
    ui::BaseWindow* frame = window->GetWindow();
    const std::string& action = payload.GetString();
    if (action == "minimise") {
      frame->Minimize();
    } else if (action == "maximise") {
      frame->IsMaximized() ? frame->Restore() : frame->Maximize();
    } else if (action == "fullscreen") {
      chrome::ExecuteCommand(window, IDC_FULLSCREEN);
    } else if (action == "close") {
      frame->Close();
    } else if (action == "flash" && !frame->IsActive()) {
      // Something has ended while the person is in another program.
      frame->FlashFrame(true);
    }
    return base::Value();
  }

  if (channel == "clipboard:write" && payload.is_string()) {
    ui::ScopedClipboardWriter writer(ui::ClipboardBuffer::kCopyPaste);
    writer.WriteText(base::UTF8ToUTF16(payload.GetString()));
    return base::Value();
  }

  if (channel == "theme:set" && payload.is_string()) {
    const std::string& theme = payload.GetString();
    // The other engine's pages are told light or dark as Chromium's are.
    look_ = theme == "black" ? "dark" : theme;
    for (const auto& [id, contents] : tabs_) {
      if (Protected* const page = PageOf(contents)) {
        page->SetLook(look_);
      }
    }
    ThemeServiceFactory::GetForProfile(window->GetProfile())
        ->SetBrowserColorScheme(
            theme == "light"
                ? ThemeService::BrowserColorScheme::kLight
                : theme == "dark" || theme == "black"
                      ? ThemeService::BrowserColorScheme::kDark
                      : ThemeService::BrowserColorScheme::kSystem);
    return base::Value();
  }

  if (channel == "find") {
    content::WebContents* contents = Find(text("id"));
    if (DrawnFor* const drawn = DrawnOf(contents)) {
      const std::string query = text("text");
      if (query.empty()) {
        drawn->sought.clear();
        drawn->page->StopFinding(true);
      } else {
        const bool forward = dict->FindBool("forward").value_or(true);
        drawn->page->Find(query, forward,
                          base::BindOnce(&ShellHandler::ProtectedFound,
                                         weak_.GetWeakPtr(), text("id"), query,
                                         forward));
      }
      return base::Value();
    }
    auto* finder = contents
                       ? find_in_page::FindTabHelper::FromWebContents(contents)
                       : nullptr;
    if (!finder) {
      return base::Value();
    }
    const std::string query = text("text");
    if (query.empty()) {
      finder->StopFinding(find_in_page::SelectionAction::kClear);
    } else {
      finder->StartFinding(base::UTF8ToUTF16(query),
                           dict->FindBool("forward").value_or(true), false,
                           true);
    }
    return base::Value();
  }

  if (channel == "find:stop" && payload.is_string()) {
    if (DrawnFor* const drawn = DrawnOf(Find(payload.GetString()))) {
      drawn->sought.clear();
      drawn->page->StopFinding(false);
      drawn->page->Focus();
      return base::Value();
    }
    if (content::WebContents* contents = Find(payload.GetString())) {
      if (auto* finder =
              find_in_page::FindTabHelper::FromWebContents(contents)) {
        finder->StopFinding(find_in_page::SelectionAction::kKeep);
      }
      contents->Focus();
    }
    return base::Value();
  }

  if (channel == "history:search" || channel == "history:recent") {
    const bool recent = channel == "history:recent";
    const std::string query = payload.is_string() ? payload.GetString() : "";
    history::HistoryService* service = HistoryServiceFactory::GetForProfile(
        window->GetProfile(), ServiceAccessType::EXPLICIT_ACCESS);
    if (!service || (!recent && query.empty())) {
      return base::Value(base::ListValue());
    }
    history::QueryOptions options;
    options.max_count = recent ? 80 : 5;
    *later = true;
    service->QueryHistory(base::UTF8ToUTF16(query), options,
                          base::BindOnce(&ShellHandler::GotHistory,
                                         weak_.GetWeakPtr(), call),
                          &tracker_);
    return base::Value();
  }

  if (channel == "history:top") {
    history::HistoryService* service = HistoryServiceFactory::GetForProfile(
        window->GetProfile(), ServiceAccessType::EXPLICIT_ACCESS);
    if (!service) {
      return base::Value(base::ListValue());
    }
    *later = true;
    // Chromium keeps count by the page, so many more pages are asked for
    // than there are sites to show.
    service->QueryMostVisitedURLs(
        150, base::BindOnce(&ShellHandler::GotTop, weak_.GetWeakPtr(), call),
        &tracker_);
    return base::Value();
  }

  if (channel == "download:act") {
    download::DownloadItem* item =
        window->GetProfile()->GetDownloadManager()->GetDownloadByGuid(
            text("id"));
    const std::string action = text("action");
    if (item && action == "cancel") {
      item->Cancel(true);
    } else if (item && action == "open") {
      item->OpenDownload();
    } else if (item && action == "show") {
      item->ShowDownloadInShell();
    }
    return base::Value();
  }

  if (channel == "login:answer" && dict) {
    auto found = login_offers_.find(text("offer"));
    if (found == login_offers_.end()) {
      return base::Value();
    }
    content::WebContents* contents = found->second.get();
    login_offers_.erase(found);
    ManagePasswordsUIController* controller =
        contents ? ManagePasswordsUIController::FromWebContents(contents)
                 : nullptr;
    if (!controller) {
      return base::Value();
    }
    const password_manager::ui::State state = controller->GetState();
    if (state != password_manager::ui::PENDING_PASSWORD_STATE &&
        state != password_manager::ui::PENDING_PASSWORD_UPDATE_STATE) {
      return base::Value();
    }
    if (dict->FindBool("ok").value_or(false)) {
      const password_manager::PasswordForm& login =
          controller->GetPendingPassword();
      controller->SavePassword(login.username_value, login.password_value);
    } else {
      controller->OnNoInteraction();
    }
    return base::Value();
  }

  if (channel == "logins:list" || channel == "logins:remove") {
    if (!logins_) {
      logins_ = std::make_unique<Logins>(window->GetProfile());
    }
    *later = true;
    Logins::Listed done = base::BindOnce(&ShellHandler::Reply,
                                         weak_.GetWeakPtr(), call);
    if (channel == "logins:remove" && payload.is_string()) {
      logins_->Remove(payload.GetString(), std::move(done));
    } else {
      logins_->List(std::move(done));
    }
    return base::Value();
  }

  if (channel == "tab:profile" && dict) {
    // The shell's name for a space's profile, less the word that says it is
    // kept on disk; here they all are.
    std::string name = text("partition");
    base::ReplaceFirstSubstringAfterOffset(&name, 0, "persist:", "");
    if (name.empty()) {
      partitions_.erase(text("id"));
    } else {
      partitions_[text("id")] = name;
    }
    return base::Value();
  }

  if (channel == "extensions:list") {
    return ExtensionList();
  }

  if (channel == "extensions:remove" && payload.is_string()) {
    std::u16string error;
    extensions::ExtensionRegistrar::Get(window->GetProfile())
        ->UninstallExtension(payload.GetString(),
                             extensions::UNINSTALL_REASON_USER_INITIATED,
                             &error);
    return ExtensionList();
  }

  if (channel == "actions:list") {
    ActionsChanged();
    return base::Value();
  }

  if (channel == "actions:run" && dict) {
    // An extension's button in the top bar was pressed: the extension is told,
    // and if it answers with a popup that hangs from where the button is.
    Profile* profile = window->GetProfile();
    const extensions::Extension* extension =
        extensions::ExtensionRegistry::Get(profile)
            ->enabled_extensions()
            .GetByID(text("id"));
    content::WebContents* active = strip->GetActiveWebContents();
    extensions::ExtensionActionRunner* runner =
        active ? extensions::ExtensionActionRunner::GetForWebContents(active)
               : nullptr;
    extensions::ExtensionAction* action =
        extension ? extensions::ExtensionActionManager::Get(profile)
                        ->GetExtensionAction(*extension)
                  : nullptr;
    if (!runner || !action) {
      return base::Value();
    }
    if (runner->RunAction(extension, true) ==
        extensions::ExtensionAction::ShowAction::kShowPopup) {
      const GURL popup = action->GetPopupUrl(
          sessions::SessionTabHelper::IdForTab(active).id());
      std::unique_ptr<extensions::ExtensionViewHost> view =
          extensions::ExtensionViewHostFactory::CreatePopupHost(*extension,
                                                                popup, window);
      const base::DictValue* box = dict->FindDict("bounds");
      if (view && box) {
        ExtensionPopup::ShowPopup(
            window, std::move(view),
            views::BubbleAnchor(host()->AnchorAt(RectOf(*box))),
            views::BubbleBorder::TOP_RIGHT, PopupShowAction::kShow,
            base::DoNothing());
      }
    }
    return base::Value();
  }

  if (channel == "history:clear") {
    if (history::HistoryService* service =
            HistoryServiceFactory::GetForProfile(
                window->GetProfile(), ServiceAccessType::EXPLICIT_ACCESS)) {
      service->ExpireHistoryBetween({}, history::kNoAppIdFilter, base::Time(),
                                    base::Time::Max(), true, base::DoNothing(),
                                    &tracker_);
    }
    return base::Value();
  }

  if (channel == "sidebar:mode" && payload.is_string()) {
    host()->SetSidebar(payload.GetString());
    return base::Value();
  }

  if (channel == "window:frame" && payload.is_dict()) {
    // How the shell frames the page. It is told how round the window itself
    // is, so that the margin it leaves can be as wide there as at the sides.
    const base::DictValue& frame = payload.GetDict();
    page_radius_ = frame.FindInt("radius").value_or(12);
    host()->SetPageRadius(page_radius_);
    for (const auto& [id, contents] : tabs_) {
      if (Protected* const page = PageOf(contents)) {
        page->SetRadius(page_radius_);
      }
    }
    host()->ShowWindowButtons(frame.FindBool("buttons").value_or(true));
    base::DictValue said;
    said.Set("corner", host()->GetWindowCorner());
    said.Set("floats", true);
    return base::Value(std::move(said));
  }

  if (channel == "note:float") {
    gfx::ImageSkia picture;
    gfx::Rect bounds;
    std::string bytes;
    if (dict) {
      bounds = RectOf(*dict);
      const std::string drawn = text("picture");
      const size_t comma = drawn.find(',');
      if (comma != std::string::npos && !bounds.IsEmpty() &&
          base::Base64Decode(std::string_view(drawn).substr(comma + 1),
                             &bytes)) {
        const SkBitmap bitmap =
            gfx::PNGCodec::Decode(base::as_byte_span(bytes));
        if (!bitmap.isNull()) {
          // As sharp as the shell has drawn it.
          picture = gfx::ImageSkia(gfx::ImageSkiaRep(
              bitmap, static_cast<float>(bitmap.width()) / bounds.width()));
        }
      }
    }
    host()->FloatNote(picture, bounds);
    return base::Value();
  }

  if (channel == "window:pointer") {
    const gfx::Point at = host()->GetPointer();
    base::DictValue said;
    said.Set("x", at.x());
    said.Set("y", at.y());
    return base::Value(std::move(said));
  }

  // Anything not yet carried over answers empty, so the shell keeps going.
  return base::Value();
}

void ShellHandler::OnTabStripModelChanged(
    TabStripModel* model,
    const TabStripModelChange& change,
    const TabStripSelectionChange& selection) {
  if (change.type() == TabStripModelChange::kInserted && !creating_) {
    for (const auto& added : change.GetInsert()->contents) {
      if (!IdOf(added.contents).empty() || added.contents == anchor_) {
        continue;
      }
      const std::string id = NewId();
      Keep(id, added.contents);
      base::DictValue made;
      made.Set("id", id);
      made.Set("target", TargetOf(added.contents));
      made.Set("url", Outward(added.contents->GetVisibleURL()));
      made.Set("active", model->GetActiveWebContents() == added.contents);
      Emit("tab:adopted", base::Value(std::move(made)));
      // It set out before it was one of the shell's tabs, so nobody stopped
      // it on its way to a site the other engine draws.
      const GURL to = added.contents->GetVisibleURL();
      if (HandsOver(added.contents, to)) {
        base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
            FROM_HERE,
            base::BindOnce(&ShellHandler::ProtectUnlessDone,
                           weak_.GetWeakPtr(), id, to, ui::PAGE_TRANSITION_LINK));
      }
    }
  } else if (change.type() == TabStripModelChange::kRemoved) {
    for (const auto& gone : change.GetRemove()->contents) {
      if (gone.contents == anchor_) {
        anchor_ = nullptr;
        if (!model->empty()) {
          base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
              FROM_HERE, base::BindOnce(&ShellHandler::EnsureAnchor,
                                        weak_.GetWeakPtr()));
        }
        continue;
      }
      const std::string id = IdOf(gone.contents);
      if (id.empty()) {
        continue;
      }
      Drop(id);
      Emit("tab:remove", base::Value(id));
    }
  } else if (change.type() == TabStripModelChange::kReplaced) {
    const std::string id = IdOf(change.GetReplace()->old_contents);
    if (!id.empty()) {
      Drop(id);
      Keep(id, change.GetReplace()->new_contents);
    }
  }
  if (selection.active_tab_changed() && !creating_ &&
      model->GetActiveWebContents()) {
    const std::string id = IdOf(model->GetActiveWebContents());
    if (!id.empty()) {
      Emit("tab:select", base::Value(id));
    }
  }
  if (selection.active_tab_changed()) {
    // What an extension's button shows can differ from tab to tab.
    ActionsChanged();
    ShowFront();
  }
}

void ShellHandler::OnTabChanged(tabs::TabHandle tab, TabChangeType change_type) {
  if (tabs::TabInterface* found = tab.Get()) {
    Report(found->GetContents());
    // A page taking up the camera or the microphone is only told of here.
    auto media = media_.find(IdOf(found->GetContents()));
    if (media != media_.end()) {
      media->second->Look();
    }
  }
}

void ShellHandler::OnTabAudioChanged(tabs::TabInterface* tab) {
  Report(tab->GetContents());
}

}  // namespace aer
