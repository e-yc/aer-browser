// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_glide.h"

#include <utility>

#include "base/time/time.h"
#include "ui/gfx/animation/animation.h"
#include "ui/gfx/animation/tween.h"
#include "ui/views/widget/widget.h"

namespace aer {

namespace {

// Out of the page it sets off at once and comes to rest softly. Home it is a
// little quicker, and settles onto the hole.
constexpr base::TimeDelta kOut = base::Milliseconds(420);
constexpr base::TimeDelta kHome = base::Milliseconds(340);

}  // namespace

Glide::Glide(views::Widget* window,
             const gfx::Rect& to,
             Way way,
             base::OnceClosure there)
    : views::AnimationDelegateViews(window),
      window_(window),
      from_(window->GetWindowBoundsInScreen()),
      to_(to),
      way_(way),
      there_(std::move(there)),
      animation_(this) {
  animation_.SetDuration(way == Way::kOut ? kOut : kHome);
  animation_.Start();
}

Glide::~Glide() = default;

void Glide::AnimationProgressed(const gfx::Animation* animation) {
  const double along = gfx::Tween::CalculateValue(
      way_ == Way::kOut ? gfx::Tween::ACCEL_20_DECEL_100
                        : gfx::Tween::ACCEL_40_DECEL_100_3,
      animation->GetCurrentValue());
  if (window_) {
    window_->SetBounds(gfx::Tween::RectValueBetween(along, from_, to_));
  }
}

void Glide::AnimationEnded(const gfx::Animation* animation) {
  if (!window_) {
    return;
  }
  // The window may be gone before this is: it is not held on to.
  views::Widget* const window = std::exchange(window_, nullptr);
  window->SetBounds(to_);
  // Whoever is told may put this away, though not before the animation has
  // let go of it.
  if (there_) {
    std::move(there_).Run();
  }
}

void Glide::AnimationCanceled(const gfx::Animation* animation) {
  AnimationEnded(animation);
}

bool MayGlide() {
  return gfx::Animation::ShouldRenderRichAnimation() &&
         !gfx::Animation::PrefersReducedMotion();
}

}  // namespace aer
