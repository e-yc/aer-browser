// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/layout/browser_view_aer_layout_impl.h"

#include <utility>

#include "chrome/browser/ui/views/frame/aer/aer_page_place.h"
#include "chrome/browser/ui/views/frame/aer/aer_window.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/views/controls/native/native_view_host.h"
#include "ui/views/controls/webview/webview.h"
#include "ui/views/view.h"
#include "ui/views/view_utils.h"

namespace {

aer::Whole WholePage(const aer::PagePlace* place) {
  return place && place->whole ? place->whole.Run() : aer::Whole::kNone;
}

}  // namespace

BrowserViewAerLayoutImpl::BrowserViewAerLayoutImpl(
    std::unique_ptr<BrowserViewLayoutDelegate> delegate,
    BrowserViewLayoutViews views)
    : BrowserViewLayoutImpl(std::move(delegate), std::move(views)) {}

BrowserViewAerLayoutImpl::~BrowserViewAerLayoutImpl() = default;

gfx::Size BrowserViewAerLayoutImpl::GetMinimumSize(
    const views::View* host) const {
  return gfx::Size(420, 300);
}

BrowserViewAerLayoutImpl::ProposedLayout
BrowserViewAerLayoutImpl::CalculateProposedLayout(
    const BrowserLayoutParams& params) const {
  ProposedLayout layout;
  const gfx::Rect area = params.visual_client_area;
  // A page in full screen covers the shell, whatever the shell asked for.
  const aer::Whole whole = WholePage(views().aer_place);

  layout.AddChild(views().aer_shell, area, true);

  // The page keeps drawing while the shell covers its place, so it is moved
  // out of sight instead of being hidden.
  gfx::Rect page(area.x(), area.y(), 800, 600);
  bool shown = false;
  if (views().aer_place) {
    const aer::PagePlace& place = *views().aer_place;
    if (!place.bounds.IsEmpty()) {
      page = place.bounds + area.OffsetFromOrigin();
      shown = !place.hidden;
    }
  }
  if (whole == aer::Whole::kPage) {
    page = area;
  } else if (!shown) {
    page.set_x(-page.width() - 4000);
  }
  layout.AddChild(views().multi_contents_view, page, true);

  if (views().aer_companion) {
    const bool beside = shown && whole != aer::Whole::kPage &&
                        views().aer_place->has_companion &&
                        !views().aer_place->companion.IsEmpty();
    layout.AddChild(views().aer_companion,
                    beside ? views().aer_place->companion +
                                 area.OffsetFromOrigin()
                           : gfx::Rect(),
                    beside);
  }

  if (views().aer_glance) {
    const bool peeking = whole != aer::Whole::kPage &&
                         views().aer_place->has_glance &&
                         !views().aer_place->glance.IsEmpty();
    gfx::Rect glance;
    if (peeking) {
      glance = whole == aer::Whole::kGlance
                   ? area
                   : views().aer_place->glance + area.OffsetFromOrigin();
    }
    layout.AddChild(views().aer_glance, glance, peeking);
  }

  if (views().aer_place && views().aer_place->anchor) {
    layout.AddChild(views().aer_place->anchor.get(),
                    views().aer_place->anchor_bounds + area.OffsetFromOrigin(),
                    true);
  }

  if (views().aer_place && views().aer_place->boxes) {
    // Where no page is to be seen, below the row the window's buttons are in.
    gfx::Rect line = page;
    if (whole != aer::Whole::kPage && !shown) {
      line = area;
      line.Offset(0, aer::kBarHeight);
    }
    line.set_height(1);
    layout.AddChild(views().aer_place->boxes.get(), line, true);
  }

  for (views::View* child : views().browser_view->children()) {
    layout.HideViewIfNotPresent(child);
  }
  return layout;
}

gfx::Rect BrowserViewAerLayoutImpl::CalculateTopContainerLayout(
    ProposedLayout& layout,
    BrowserLayoutParams params,
    bool needs_exclusion) const {
  return gfx::Rect();
}

void BrowserViewAerLayoutImpl::DoPostLayoutVisualAdjustments(
    const BrowserLayoutParams& params) {
  // Nothing is rounded where a page fills the screen.
  const float radius = views().aer_place ? views().aer_place->radius : 0;
  const aer::Whole whole = WholePage(views().aer_place);
  views().multi_contents_view->SetBackgroundRadii(
      gfx::RoundedCornersF(whole == aer::Whole::kPage ? 0 : radius));
  const auto round = [](views::View* view, float by) {
    if (auto* const page = views::AsViewClass<views::WebView>(view);
        page && page->holder()->native_view()) {
      page->holder()->SetNativeViewCornerRadii(gfx::RoundedCornersF(by));
    }
  };
  round(views().aer_companion.get(), radius);
  round(views().aer_glance.get(), whole == aer::Whole::kGlance ? 0 : radius);
}
