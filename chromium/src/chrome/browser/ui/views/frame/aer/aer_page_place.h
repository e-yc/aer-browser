// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PAGE_PLACE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PAGE_PLACE_H_

#include "base/memory/raw_ptr.h"
#include "ui/gfx/geometry/rect.h"

namespace views {
class View;
}

namespace aer {

// Where the shell wants the active page, in the window's client coordinates.
// The shell's view owns one; the window's layout reads it.
struct PagePlace {
  gfx::Rect bounds;
  bool hidden = true;
  // A second page beside the first, when two tabs are shown at once.
  gfx::Rect companion;
  bool has_companion = false;
  // A page floating over the first, as a peek at a link.
  gfx::Rect glance;
  bool has_glance = false;
  int radius = 12;
  // A spot the shell pointed at, for a native bubble to hang from: the view
  // that stands there, and where it stands.
  raw_ptr<views::View> anchor = nullptr;
  gfx::Rect anchor_bounds;
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PAGE_PLACE_H_
