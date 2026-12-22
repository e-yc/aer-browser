// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_shell_view.h"

#include "chrome/browser/ui/browser_window/public/browser_window_interface.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_handler.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_ui.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/views/controls/native/native_view_host.h"
#include "chrome/browser/ui/views/frame/browser_view.h"
#include "content/public/browser/navigation_controller.h"
#include "content/public/browser/web_contents.h"
#include "ui/base/metadata/metadata_impl_macros.h"
#include "base/functional/bind.h"
#include "base/functional/callback_helpers.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/profiles/profile.h"
#include "third_party/blink/public/mojom/page/draggable_region.mojom.h"
#include "ui/display/screen.h"
#include "ui/events/event.h"
#include "ui/events/types/event_type.h"
#include "ui/gfx/draggable_region.h"
#include "ui/views/widget/widget.h"
#include "url/gurl.h"

namespace aer {

namespace {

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

ShellView::ShellView(BrowserView* browser_view)
    : views::WebView(browser_view->GetProfile()), browser_view_(browser_view) {
  RegisterShell();
}

ShellView::~ShellView() {
  if (loaded_ && web_contents()) {
    ShellHost::Attach(web_contents(), nullptr);
    web_contents()->SetDelegate(nullptr);
  }
}

bool ShellView::IsPositionInWindowCaption(const gfx::Point& point) const {
  if (!draggable_ || !draggable_->contains(point.x(), point.y())) {
    return false;
  }
  return place_.hidden || !place_.bounds.Contains(point);
}

BrowserWindowInterface* ShellView::GetAerBrowser() {
  return browser_view_->browser();
}

void ShellView::SetPageBounds(const gfx::Rect& bounds) {
  if (place_.bounds == bounds) {
    return;
  }
  place_.bounds = bounds;
  browser_view_->InvalidateLayout();
}

void ShellView::SetPageHidden(bool hidden) {
  if (place_.hidden == hidden) {
    return;
  }
  place_.hidden = hidden;
  browser_view_->InvalidateLayout();
}

void ShellView::SetPageRadius(int radius) {
  if (place_.radius == radius) {
    return;
  }
  place_.radius = radius;
  browser_view_->InvalidateLayout();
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
  if (contents) {
    companion_->holder()->SetNativeViewCornerRadii(
        gfx::RoundedCornersF(place_.radius));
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
  if (glance_->web_contents() != contents) {
    glance_->SetWebContents(contents);
  }
  if (contents) {
    glance_->holder()->SetNativeViewCornerRadii(
        gfx::RoundedCornersF(place_.radius));
  }
  place_.has_glance = contents != nullptr;
  place_.glance = bounds;
  browser_view_->InvalidateLayout();
}

content::WebContents* ShellView::GetGlance() {
  return glance_ ? glance_->web_contents() : nullptr;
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
  if (place_.hidden || sidebar_ == "shown" || place_.bounds.IsEmpty()) {
    return;
  }
  gfx::Point at = display::Screen::Get()->GetCursorScreenPoint();
  views::View::ConvertPointFromScreen(this, &at);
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

BEGIN_METADATA(ShellView)
END_METADATA

}  // namespace aer
