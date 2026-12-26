// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_GLIDE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_GLIDE_H_

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "ui/gfx/animation/linear_animation.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/views/animation/animation_delegate_views.h"

namespace gfx {
class Animation;
}

namespace views {
class Widget;
}

namespace aer {

// A video lifted out of its page floats in a window of its own. It does not
// come out of nothing there: it leaves from where it lay in the page and
// glides to its place, and put back, it glides home and lands on the hole it
// left (src/sites/hole.ts) before the page has it again.
//
// A Glide is one such way of a window, from where it is to somewhere else. It
// ends by itself. Taken away before that, it leaves the window where it had
// got to, and says nothing.
class Glide : public views::AnimationDelegateViews {
 public:
  enum class Way { kOut, kHome };

  // `there` runs once the window has arrived.
  Glide(views::Widget* window,
        const gfx::Rect& to,
        Way way,
        base::OnceClosure there);
  Glide(const Glide&) = delete;
  Glide& operator=(const Glide&) = delete;
  ~Glide() override;

  Way way() const { return way_; }
  const gfx::Rect& to() const { return to_; }

  // views::AnimationDelegateViews:
  void AnimationProgressed(const gfx::Animation* animation) override;
  void AnimationEnded(const gfx::Animation* animation) override;
  void AnimationCanceled(const gfx::Animation* animation) override;

 private:
  raw_ptr<views::Widget> window_;
  const gfx::Rect from_;
  const gfx::Rect to_;
  const Way way_;
  base::OnceClosure there_;
  gfx::LinearAnimation animation_;
};

// Whether windows glide at all: not for one who has asked the computer for
// less motion.
bool MayGlide();

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_GLIDE_H_
