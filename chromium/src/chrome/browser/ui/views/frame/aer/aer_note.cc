// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_note.h"

#include <utility>

#include "base/functional/bind.h"
#include "base/time/time.h"
#include "ui/base/models/image_model.h"
#include "ui/compositor/layer.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/image/image_skia.h"
#include "ui/views/animation/animation_builder.h"
#include "ui/views/controls/image_view.h"
#include "ui/views/view_utils.h"
#include "ui/views/widget/widget.h"

namespace aer {

namespace {

constexpr base::TimeDelta kFade = base::Milliseconds(160);

}  // namespace

Note::Note() = default;

Note::~Note() = default;

views::ImageView* Note::Picture() {
  return views::AsViewClass<views::ImageView>(widget_->GetContentsView());
}

void Note::Show(views::Widget* window,
                const gfx::ImageSkia& picture,
                const gfx::Rect& bounds) {
  if (!widget_) {
    views::Widget::InitParams params(
        views::Widget::InitParams::CLIENT_OWNS_WIDGET,
        views::Widget::InitParams::TYPE_POPUP);
    params.name = "AerNote";
    params.parent = window->GetNativeView();
    params.opacity = views::Widget::InitParams::WindowOpacity::kTranslucent;
    params.shadow_type = views::Widget::InitParams::ShadowType::kNone;
    params.activatable = views::Widget::InitParams::Activatable::kNo;
    // The page beneath is pressed as if nothing were there.
    params.accept_events = false;
    params.bounds = bounds;
    widget_ = std::make_unique<views::Widget>();
    widget_->Init(std::move(params));
    widget_->SetVisibilityChangedAnimationsEnabled(false);
    views::View* const contents =
        widget_->SetContentsView(std::make_unique<views::ImageView>());
    contents->SetPaintToLayer();
    contents->layer()->SetFillsBoundsOpaquely(false);
    contents->layer()->SetOpacity(0);
  }
  Picture()->SetImage(ui::ImageModel::FromImageSkia(picture));
  widget_->SetBounds(bounds);
  widget_->ShowInactive();
  shown_ = true;
  views::AnimationBuilder()
      .SetPreemptionStrategy(
          ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET)
      .Once()
      .SetDuration(kFade)
      .SetOpacity(Picture(), 1);
}

void Note::PutAway() {
  if (!shown_) {
    return;
  }
  shown_ = false;
  views::AnimationBuilder()
      .SetPreemptionStrategy(
          ui::LayerAnimator::IMMEDIATELY_ANIMATE_TO_NEW_TARGET)
      .OnEnded(base::BindOnce(&Note::Hide, weak_.GetWeakPtr()))
      .Once()
      .SetDuration(kFade)
      .SetOpacity(Picture(), 0);
}

void Note::Hide() {
  if (!shown_) {
    widget_->Hide();
  }
}

}  // namespace aer
