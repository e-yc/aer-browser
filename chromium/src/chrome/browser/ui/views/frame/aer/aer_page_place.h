// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PAGE_PLACE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PAGE_PLACE_H_

#include "base/functional/callback.h"
#include "base/memory/raw_ptr.h"
#include "ui/gfx/geometry/rect.h"

namespace views {
class View;
}

namespace aer {

// The page that has the whole window, shell and all, because it asked for the
// full screen: none, the active one, or the peek floating over it.
enum class Whole { kNone, kPage, kGlance };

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
  // Asked at every layout: it is the browser that knows, not the shell.
  base::RepeatingCallback<Whole()> whole;
  // A spot the shell pointed at, for a native bubble to hang from: the view
  // that stands there, and where it stands.
  raw_ptr<views::View> anchor = nullptr;
  gfx::Rect anchor_bounds;
  // The boxes Chromium has of its own, such as the one that offers to keep an
  // address, hang from its toolbar. Nobody sees that here, so they hang from
  // this, which lies along the top of the page.
  raw_ptr<views::View> boxes = nullptr;
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PAGE_PLACE_H_
