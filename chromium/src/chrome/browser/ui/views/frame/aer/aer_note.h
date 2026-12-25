// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_NOTE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_NOTE_H_

#include <memory>

#include "base/memory/weak_ptr.h"

namespace gfx {
class ImageSkia;
class Rect;
}  // namespace gfx

namespace views {
class ImageView;
class Widget;
}  // namespace views

namespace aer {

// A few words that float over the page for a moment. The shell draws them, but
// it lies beneath the page and cannot show them there itself.
class Note {
 public:
  Note();
  Note(const Note&) = delete;
  Note& operator=(const Note&) = delete;
  ~Note();

  // Shows the picture at that place on the screen, above `window`, in place of
  // the one before.
  void Show(views::Widget* window,
            const gfx::ImageSkia& picture,
            const gfx::Rect& bounds);
  void PutAway();

 private:
  views::ImageView* Picture();
  void Hide();

  std::unique_ptr<views::Widget> widget_;
  bool shown_ = false;
  base::WeakPtrFactory<Note> weak_{this};
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_NOTE_H_
