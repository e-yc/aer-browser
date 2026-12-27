// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_shell_view.h"

#include "chrome/browser/file_select_helper.h"
#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/exclusive_access/exclusive_access_manager.h"
#include "chrome/browser/ui/exclusive_access/fullscreen_controller.h"
#include "chrome/browser/ui/tabs/tab_strip_model.h"
#include "chrome/browser/ui/views/frame/aer/aer_note.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_handler.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_ui.h"
#include "chrome/browser/ui/views/frame/aer/aer_window.h"
#include "chrome/browser/ui/views/frame/browser_frame_view.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "chrome/browser/ui/views/frame/browser_widget.h"
#include "content/public/browser/file_select_listener.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "base/containers/flat_map.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/no_destructor.h"
#include "base/task/sequenced_task_runner.h"
#include "build/build_config.h"
#include "chrome/browser/profiles/profile.h"
#include "third_party/blink/public/mojom/page/draggable_region.mojom.h"
#include "ui/display/screen.h"
#include "ui/events/event.h"
#include "ui/events/types/event_type.h"
#include "ui/gfx/draggable_region.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/views/widget/widget.h"
#include "url/gurl.h"

#if BUILDFLAG(IS_MAC)
#include "chrome/browser/ui/views/frame/aer/aer_window_mac.h"
#endif

namespace aer {

namespace {

// The window with the shell, for each profile.
base::flat_map<Profile*, BrowserWindowInterface*>& Windows() {
  static base::NoDestructor<base::flat_map<Profile*, BrowserWindowInterface*>>
      windows;
  return *windows;
}

// Shows a tab that is not the active one. Clicking into it tells the shell,
// which makes it the active side of the split.
class CompanionView : public views::WebView {
 public:
  CompanionView(Profile* profile, base::RepeatingClosure focused)
      : views::WebView(profile), focused_(std::move(focused)) {}

  void OnFocus() override {
    views::WebView::OnFocus();
    focused_.Run();
  }

 private:
  base::RepeatingClosure focused_;
};

}  // namespace

// Tells the shell's view of every move of the pointer in its window.
class PointerWatch : public ui::EventObserver {
 public:
  explicit PointerWatch(base::RepeatingClosure moved)
      : moved_(std::move(moved)) {}

  void OnEvent(const ui::Event& event) override { moved_.Run(); }

 private:
  base::RepeatingClosure moved_;
};

BrowserWindowInterface* ShellWindow(Profile* profile) {
  const auto window = Windows().find(profile);
  // One that is on its way out is no longer there for anything.
  return window == Windows().end() || window->second->IsDeleteScheduled()
             ? nullptr
             : window->second;
}

bool GetsShell(BrowserWindowInterface* browser) {
  Profile* const profile = browser->GetProfile();
  return Enabled() &&
         browser->GetType() == BrowserWindowInterface::Type::TYPE_NORMAL &&
         !profile->IsOffTheRecord() && !ShellWindow(profile);
}

ShellView::ShellView(BrowserView* browser_view)
    : views::WebView(browser_view->GetProfile()), browser_view_(browser_view) {
  RegisterShell();
  Windows()[browser_view->GetProfile()] = browser_view->browser();
  place_.whole = base::BindRepeating(&ShellView::WholePage,
                                     base::Unretained(this));
}

ShellView::~ShellView() {
  const BrowserWindowInterface* const window = browser_view_->browser();
  base::EraseIf(Windows(),
                [window](const auto& entry) { return entry.second == window; });
  if (loaded_ && web_contents()) {
    ShellHost::Attach(web_contents(), nullptr);
    web_contents()->SetDelegate(nullptr);
  }
}

// Every change of it comes with a new layout, by Chromium's own doing: the
// window changes size, or the browser is told to draw its top anew.
Whole ShellView::WholePage() const {
  // The window is laid out once or twice before it has one of these.
  ExclusiveAccessManager* const access =
      ExclusiveAccessManager::From(browser_view_->browser());
  content::WebContents* const page =
      access ? access->fullscreen_controller()->exclusive_access_tab()
             : nullptr;
  if (!page) {
    return Whole::kNone;
  }
  return glance_ && page == glance_->web_contents() ? Whole::kGlance
                                                    : Whole::kPage;
}

bool ShellView::IsPositionInWindowCaption(const gfx::Point& point) const {
  if (!draggable_ || !draggable_->contains(point.x(), point.y()) ||
      WholePage() != Whole::kNone) {
    return false;
  }
  return page_hidden_ || !place_.bounds.Contains(point);
}

BrowserWindowInterface* ShellView::GetAerBrowser() {
  return browser_view_->browser();
}

void ShellView::SetPageBounds(const gfx::Rect& bounds) {
  if (place_.bounds == bounds) {
    return;
  }
  place_.bounds = bounds;
  PlaceProtected();
  browser_view_->InvalidateLayout();
}

gfx::Rect ShellView::GetPageBounds() {
  return place_.bounds;
}

void ShellView::SetPageHidden(bool hidden) {
  if (page_hidden_ == hidden) {
    return;
  }
  page_hidden_ = hidden;
  place_.hidden = hidden || (protected_ && protected_->native_view());
  PlaceProtected();
  browser_view_->InvalidateLayout();
}

void ShellView::SetProtected(gfx::NativeView view) {
  if (!protected_) {
    if (!view) {
      return;
    }
    auto holder = std::make_unique<views::NativeViewHost>();
    holder->SetVisible(false);
    protected_ = AddChildView(std::move(holder));
  }
  if (protected_->native_view() != view) {
    if (protected_->native_view()) {
      protected_->Detach();
    }
    if (view) {
      protected_->Attach(view);
    }
  }
  place_.hidden = page_hidden_ || view;
  PlaceProtected();
  browser_view_->InvalidateLayout();
}

void ShellView::PlaceProtected() {
  if (!protected_) {
    return;
  }
  protected_->SetBoundsRect(place_.bounds);
  protected_->SetVisible(protected_->native_view() && !page_hidden_ &&
                         !place_.bounds.IsEmpty());
}

void ShellView::SetPageRadius(int radius) {
  if (place_.radius == radius) {
    return;
  }
  place_.radius = radius;
  browser_view_->InvalidateLayout();
}

int ShellView::GetWindowCorner() {
#if BUILDFLAG(IS_MAC)
  return browser_view_->browser_widget()
      ->GetFrameView()
      ->GetRestoredWindowCornerRadius();
#else
  // As Windows 11 rounds them.
  return 8;
#endif
}

void ShellView::ShowWindowButtons(bool shown) {
#if BUILDFLAG(IS_MAC)
  ShowMacWindowButtons(GetWidget()->GetNativeWindow(), shown);
#endif
}

gfx::Point ShellView::GetPointer() {
  gfx::Point at = display::Screen::Get()->GetCursorScreenPoint();
  views::View::ConvertPointFromScreen(this, &at);
  return at;
}

void ShellView::FloatNote(const gfx::ImageSkia& picture,
                          const gfx::Rect& bounds) {
  // Nothing lies over a page that has the full screen.
  if (picture.isNull() || WholePage() != Whole::kNone) {
    if (note_) {
      note_->PutAway();
    }
    return;
  }
  if (!note_) {
    note_ = std::make_unique<Note>();
  }
  gfx::Rect on_screen = bounds;
  views::View::ConvertRectToScreen(this, &on_screen);
  note_->Show(GetWidget(), picture, on_screen);
}

std::unique_ptr<views::WebView> ShellView::MakeCompanionView() {
  auto view = std::make_unique<CompanionView>(
      browser_view_->GetProfile(),
      base::BindRepeating(&ShellView::CompanionFocused,
                          base::Unretained(this)));
  view->SetVisible(false);
  companion_ = view.get();
  return view;
}

void ShellView::SetCompanion(content::WebContents* contents,
                             const gfx::Rect& bounds) {
  if (!companion_) {
    return;
  }
  if (companion_->web_contents() != contents) {
    companion_->SetWebContents(contents);
  }
  place_.has_companion = contents != nullptr;
  place_.companion = bounds;
  browser_view_->InvalidateLayout();
}

content::WebContents* ShellView::GetCompanion() {
  return companion_ ? companion_->web_contents() : nullptr;
}

std::unique_ptr<views::WebView> ShellView::MakeGlanceView() {
  auto view = std::make_unique<CompanionView>(browser_view_->GetProfile(),
                                              base::DoNothing());
  view->SetVisible(false);
  glance_ = view.get();
  return view;
}

void ShellView::SetGlance(content::WebContents* contents,
                          const gfx::Rect& bounds) {
  if (!glance_) {
    return;
  }
  content::WebContents* const before = glance_->web_contents();
  bool typed_into = false;
  if (before != contents) {
    // The shell draws the frame a peek floats in, and has to be seen for it.
    // Windows sends messages while the window changes; one may close it.
    if (contents) {
      const base::WeakPtr<ShellView> self = weak_.GetWeakPtr();
      LeaveFullscreen(browser_view_->browser());
      if (!self) {
        return;
      }
    }
    if (before && before->GetRenderWidgetHostView()) {
      typed_into = before->GetRenderWidgetHostView()->HasFocus();
    }
    glance_->SetWebContents(contents);
  }
  place_.has_glance = contents != nullptr;
  place_.glance = bounds;
  browser_view_->InvalidateLayout();
  if (before == contents) {
    return;
  }
  // A peek is what the person has turned to, so it has the keyboard; and when
  // it goes, the page beneath it has it again.
  if (contents) {
    // It takes it only once it stands in its place.
    browser_view_->GetWidget()->LayoutRootViewIfNecessary();
    contents->Focus();
  } else if (content::WebContents* const beneath =
                 browser_view_->browser()
                     ->GetTabStripModel()
                     ->GetActiveWebContents();
             typed_into && beneath) {
    beneath->Focus();
  }
}

content::WebContents* ShellView::GetGlance() {
  return glance_ ? glance_->web_contents() : nullptr;
}

void ShellView::LetGo(content::WebContents* contents) {
  if (contents && GetCompanion() == contents) {
    SetCompanion(nullptr, gfx::Rect());
  }
  if (contents && GetGlance() == contents) {
    SetGlance(nullptr, gfx::Rect());
  }
}

std::unique_ptr<views::View> ShellView::MakeBoxAnchor() {
  auto anchor = std::make_unique<views::View>();
  anchor->SetCanProcessEventsWithinSubtree(false);
  place_.boxes = anchor.get();
  return anchor;
}

views::View* ShellView::AnchorAt(const gfx::Rect& bounds) {
  if (!place_.anchor) {
    auto anchor = std::make_unique<views::View>();
    anchor->SetCanProcessEventsWithinSubtree(false);
    place_.anchor = browser_view_->AddChildView(std::move(anchor));
  }
  place_.anchor_bounds = bounds;
  // Whatever hangs from it reads its place at once, ahead of the next layout.
  place_.anchor->SetBoundsRect(bounds + this->bounds().OffsetFromOrigin());
  place_.anchor->SetVisible(true);
  browser_view_->InvalidateLayout();
  return place_.anchor;
}

void ShellView::SetSidebar(const std::string& mode) {
  sidebar_ = mode;
}

void ShellView::SetSidebarRight(bool right) {
  sidebar_right_ = right;
}

// The pointer over the live page: coming to the page's edge on the sidebar's
// side calls a tucked-away sidebar out, and going back to the page puts a
// peeking one away.
void ShellView::PointerMoved() {
  if (page_hidden_ || sidebar_ == "shown" || place_.bounds.IsEmpty() ||
      WholePage() != Whole::kNone) {
    return;
  }
  const gfx::Point at = GetPointer();
  if (!place_.bounds.Contains(at)) {
    return;
  }
  const int reach = 10;
  const bool at_edge = sidebar_right_ ? at.x() >= place_.bounds.right() - reach
                                      : at.x() <= place_.bounds.x() + reach;
  ShellHandler* handler = ShellHandler::For(browser_view_->browser());
  if (!handler) {
    return;
  }
  if (sidebar_ == "peek") {
    sidebar_ = "compact";
    handler->Emit("page:entered", base::Value());
  } else if (sidebar_ == "compact" && at_edge) {
    sidebar_ = "peek";
    handler->Emit("edge:touched", base::Value());
  }
}

void ShellView::RemovedFromWidget() {
  note_.reset();
  pointer_.reset();
  views::WebView::RemovedFromWidget();
}

void ShellView::CompanionFocused() {
  if (ShellHandler* handler = ShellHandler::For(browser_view_->browser())) {
    handler->CompanionFocused();
  }
}

void ShellView::AddedToWidget() {
  views::WebView::AddedToWidget();
  if (!pointer_) {
    watch_ = std::make_unique<PointerWatch>(base::BindRepeating(
        &ShellView::PointerMoved, base::Unretained(this)));
    pointer_ = views::EventMonitor::CreateWindowMonitor(
        watch_.get(), GetWidget()->GetNativeWindow(),
        {ui::EventType::kMouseMoved});
  }
  if (loaded_) {
    return;
  }
  loaded_ = true;
  content::WebContents* shell = GetWebContents();
  shell->SetDelegate(this);
  shell->SetSupportsDraggableRegions(true);
  ShellHost::Attach(shell, this);
  LoadInitialURL(GURL(kShellURL));
}

void ShellView::PrimaryMainFrameRenderProcessGone(
    base::TerminationStatus status) {
  // The window is unusable without its shell, so it comes straight back.
  // Not from inside this notice: the rest of the browser has not yet
  // finished with the process that died.
  base::SequencedTaskRunner::GetCurrentDefault()->PostTask(
      FROM_HERE, base::BindOnce(&ShellView::Revive, weak_.GetWeakPtr()));
}

void ShellView::Revive() {
  if (web_contents() && web_contents()->IsCrashed()) {
    web_contents()->GetController().Reload(content::ReloadType::NORMAL, false);
  }
}

void ShellView::DraggableRegionsChanged(
    const std::vector<blink::mojom::DraggableRegionPtr>& regions,
    content::WebContents* contents) {
  draggable_ = gfx::DraggableRegionsToSkRegion(regions);
}

bool ShellView::HandleKeyboardEvent(
    content::WebContents* source,
    const input::NativeWebKeyboardEvent& event) {
  return keys_.HandleKeyboardEvent(event, GetFocusManager());
}

bool ShellView::HandleContextMenu(content::RenderFrameHost& render_frame_host,
                                  const content::ContextMenuParams& params) {
  // The shell draws its own menus.
  return true;
}

// The shell's styles can tell a window that fills the screen: a Mac puts the
// window's own buttons away there.
blink::mojom::DisplayMode ShellView::GetDisplayMode(
    const content::WebContents* contents) {
  return browser_view_->IsFullscreen() ? blink::mojom::DisplayMode::kFullscreen
                                       : blink::mojom::DisplayMode::kBrowser;
}

// The shell asks for a file in one place: a picture of the person's own, to
// lie behind the page a new tab opens on.
void ShellView::RunFileChooser(
    content::RenderFrameHost* render_frame_host,
    scoped_refptr<content::FileSelectListener> listener,
    const blink::mojom::FileChooserParams& params) {
  FileSelectHelper::RunFileChooser(render_frame_host, std::move(listener),
                                   params);
}

BEGIN_METADATA(ShellView)
END_METADATA

}  // namespace aer
