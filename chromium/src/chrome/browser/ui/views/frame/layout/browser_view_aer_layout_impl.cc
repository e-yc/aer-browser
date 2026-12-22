// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/layout/browser_view_aer_layout_impl.h"

#include <utility>

#include "chrome/browser/ui/views/frame/aer/aer_page_place.h"
#include "chrome/browser/ui/views/frame/multi_contents_view.h"
#include "ui/gfx/geometry/rounded_corners_f.h"
#include "ui/views/view.h"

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
  if (!shown) {
    page.set_x(-page.width() - 4000);
  }
  layout.AddChild(views().multi_contents_view, page, true);

  if (views().aer_companion) {
    const bool beside = shown && views().aer_place->has_companion &&
                        !views().aer_place->companion.IsEmpty();
    layout.AddChild(views().aer_companion,
                    beside ? views().aer_place->companion +
                                 area.OffsetFromOrigin()
                           : gfx::Rect(),
                    beside);
  }

  if (views().aer_glance) {
    const bool peeking = views().aer_place->has_glance &&
                         !views().aer_place->glance.IsEmpty();
    layout.AddChild(views().aer_glance,
                    peeking ? views().aer_place->glance + area.OffsetFromOrigin()
                            : gfx::Rect(),
                    peeking);
  }

  if (views().aer_place && views().aer_place->anchor) {
    layout.AddChild(views().aer_place->anchor.get(),
                    views().aer_place->anchor_bounds + area.OffsetFromOrigin(),
                    true);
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
  const float radius = views().aer_place ? views().aer_place->radius : 0;
  views().multi_contents_view->SetBackgroundRadii(
      gfx::RoundedCornersF(radius));
}
