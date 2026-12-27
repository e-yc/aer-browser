// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_VIEW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_VIEW_H_

#include <memory>
#include <optional>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "chrome/browser/ui/views/frame/aer/aer_page_place.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_host.h"
#include "content/public/browser/web_contents_delegate.h"
#include "third_party/skia/include/core/SkRegion.h"
#include "ui/base/metadata/metadata_header_macros.h"
#include "ui/events/event_observer.h"
#include "ui/views/event_monitor.h"
#include "ui/views/controls/webview/unhandled_keyboard_event_handler.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/webview/webview.h"

class BrowserView;

namespace aer {

class Note;
class PointerWatch;

// The view that shows the shell: it fills the window, beneath the page.
class ShellView : public views::WebView, public ShellHost {
  METADATA_HEADER(ShellView, views::WebView)

 public:
  explicit ShellView(BrowserView* browser_view);
  ShellView(const ShellView&) = delete;
  ShellView& operator=(const ShellView&) = delete;
  ~ShellView() override;

  const PagePlace* place() const { return &place_; }

  // Which page has the whole window, if one does.
  Whole WholePage() const;

  // Whether the point, in this view's coordinates, is somewhere the shell
  // marked as a handle for moving the window, and is not covered by the page.
  bool IsPositionInWindowCaption(const gfx::Point& point) const;

  // ShellHost:
  BrowserWindowInterface* GetAerBrowser() override;
  void SetPageBounds(const gfx::Rect& bounds) override;
  gfx::Rect GetPageBounds() override;
  void SetPageHidden(bool hidden) override;
  void SetPageRadius(int radius) override;
  int GetWindowCorner() override;
  void ShowWindowButtons(bool shown) override;
  gfx::Point GetPointer() override;
  void FloatNote(const gfx::ImageSkia& picture,
                 const gfx::Rect& bounds) override;
  void SetCompanion(content::WebContents* contents,
                    const gfx::Rect& bounds) override;
  content::WebContents* GetCompanion() override;

  // The view the second page of a split is shown in. The window owns it and
  // puts it above the first page.
  std::unique_ptr<views::WebView> MakeCompanionView();
  // And the one a peek floats in, above both.
  std::unique_ptr<views::WebView> MakeGlanceView();
  void SetGlance(content::WebContents* contents,
                 const gfx::Rect& bounds) override;
  content::WebContents* GetGlance() override;
  void SetProtected(gfx::NativeView view) override;

  // This page is about to be the active tab, and a page is shown in one place
  // only.
  void LetGo(content::WebContents* contents);
  views::View* AnchorAt(const gfx::Rect& bounds) override;
  // What Chromium's own boxes hang from, see PagePlace.
  std::unique_ptr<views::View> MakeBoxAnchor();
  void SetSidebar(const std::string& mode) override;
  void SetSidebarRight(bool right) override;

  // views::WebView:
  void AddedToWidget() override;
  void RemovedFromWidget() override;
  void PrimaryMainFrameRenderProcessGone(
      base::TerminationStatus status) override;

  // content::WebContentsDelegate:
  void DraggableRegionsChanged(
      const std::vector<blink::mojom::DraggableRegionPtr>& regions,
      content::WebContents* contents) override;
  bool HandleKeyboardEvent(content::WebContents* source,
                           const input::NativeWebKeyboardEvent& event) override;
  bool HandleContextMenu(content::RenderFrameHost& render_frame_host,
                         const content::ContextMenuParams& params) override;
  blink::mojom::DisplayMode GetDisplayMode(
      const content::WebContents* contents) override;
  void RunFileChooser(content::RenderFrameHost* render_frame_host,
                      scoped_refptr<content::FileSelectListener> listener,
                      const blink::mojom::FileChooserParams& params) override;

 private:
  void Revive();
  void PointerMoved();
  void CompanionFocused();
  // Puts the view of the computer's own engine where the page goes, or away.
  void PlaceProtected();

  std::unique_ptr<Note> note_;
  raw_ptr<views::WebView> companion_ = nullptr;
  raw_ptr<views::WebView> glance_ = nullptr;

  // Holds the view of the computer's own engine, above the shell's page and
  // beneath Chromium's, which is out of sight meanwhile.
  raw_ptr<views::NativeViewHost> protected_ = nullptr;
  // What the shell said of the page. `place_` says it of Chromium's page,
  // which is hidden as well while the other engine's is shown.
  bool page_hidden_ = true;
  raw_ptr<BrowserView> browser_view_;
  PagePlace place_;
  std::optional<SkRegion> draggable_;
  bool loaded_ = false;
  std::string sidebar_ = "shown";
  bool sidebar_right_ = false;
  std::unique_ptr<PointerWatch> watch_;
  std::unique_ptr<views::EventMonitor> pointer_;
  views::UnhandledKeyboardEventHandler keys_;
  base::WeakPtrFactory<ShellView> weak_{this};
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_VIEW_H_
