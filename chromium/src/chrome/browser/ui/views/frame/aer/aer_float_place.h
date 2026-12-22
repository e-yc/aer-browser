// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_FLOAT_PLACE_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_FLOAT_PLACE_H_

#include <algorithm>
#include <cmath>
#include <cstdlib>

#include "base/numerics/safe_conversions.h"
#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"
#include "ui/gfx/geometry/vector2d.h"

namespace aer {

// Where a window stands on a screen, told from the corner it is nearest to,
// so that it is in the same spot on a screen of another size.
struct FloatPlace {
  bool right = true;
  bool bottom = true;
  // How far in from that corner.
  gfx::Vector2d inset;
  // How large the person made it. Empty if they only ever moved it.
  gfx::Size size;

  friend bool operator==(const FloatPlace&, const FloatPlace&) = default;
};

// `area` is the part of the screen that windows may use.
inline FloatPlace NoteFloat(const gfx::Rect& bounds, const gfx::Rect& area) {
  FloatPlace place;
  place.right = bounds.CenterPoint().x() >= area.CenterPoint().x();
  place.bottom = bounds.CenterPoint().y() >= area.CenterPoint().y();
  // One that hangs over the edge comes back whole.
  place.inset = gfx::Vector2d(
      std::max(0, place.right ? area.right() - bounds.right()
                              : bounds.x() - area.x()),
      std::max(0, place.bottom ? area.bottom() - bounds.bottom()
                               : bounds.y() - area.y()));
  place.size = bounds.size();
  return place;
}

// A window of `size` at that place.
inline gfx::Rect RecallFloat(const FloatPlace& place,
                             const gfx::Size& size,
                             const gfx::Rect& area) {
  gfx::Rect bounds(
      gfx::Point(place.right ? area.right() - place.inset.x() - size.width()
                             : area.x() + place.inset.x(),
                 place.bottom ? area.bottom() - place.inset.y() - size.height()
                              : area.y() + place.inset.y()),
      size);
  bounds.AdjustToFit(area);
  return bounds;
}

// The size for a video of this `shape` where another was left at `kept`: the
// same if their shapes are alike, and otherwise one that takes up as much of
// the screen, so that a tall video does not come out as wide as a film.
inline gfx::Size FitVideo(const gfx::Size& kept,
                          const gfx::Size& shape,
                          const gfx::Size& smallest,
                          const gfx::Size& largest) {
  const double ratio = static_cast<double>(shape.width()) / shape.height();
  double width = kept.width();
  if (std::abs(width / ratio - kept.height()) > 1) {
    width = std::sqrt(width * kept.height() * ratio);
  }
  // Within the limits both ways, in the same shape as long as that can be.
  width = std::min({width, static_cast<double>(largest.width()),
                    largest.height() * ratio});
  width = std::max({width, static_cast<double>(smallest.width()),
                    smallest.height() * ratio});
  gfx::Size size(base::ClampRound(width), base::ClampRound(width / ratio));
  size.SetToMin(largest);
  size.SetToMax(smallest);
  return size;
}

// Whether two bounds' corners, or sizes, are the same but for rounding.
inline bool SameSpot(const gfx::Rect& a, const gfx::Rect& b) {
  return std::abs(a.x() - b.x()) <= 1 && std::abs(a.y() - b.y()) <= 1;
}
inline bool SameSize(const gfx::Rect& a, const gfx::Rect& b) {
  return std::abs(a.width() - b.width()) <= 1 &&
         std::abs(a.height() - b.height()) <= 1;
}

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_FLOAT_PLACE_H_
