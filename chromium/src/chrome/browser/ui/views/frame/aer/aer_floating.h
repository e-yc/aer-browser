// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_FLOATING_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_FLOATING_H_

#include "base/values.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/geometry/size.h"

namespace content {
class WebContents;
}

namespace aer {

// A window that floats over the others on behalf of a site: its video, or a
// small page of its own, such as the one a call goes on in. Each site's comes
// back to where the person last had it, and as large as they made it, where
// Chromium would open every one in the bottom right corner.
enum class Floating { kVideo, kPage };

// Such a window is about to appear for the page `opener`. `bounds` is where
// Chromium would put it, and becomes where it is to go. `shape` is the video's
// own size, or the size a page asked for, which may be none.
void PlaceFloating(content::WebContents* opener,
                   Floating kind,
                   const gfx::Size& shape,
                   const gfx::Size& smallest,
                   gfx::Rect* bounds);

// Chromium is changing the bounds of one that is in sight, as when the next
// video has another shape. That is not the person's doing.
void RefitVideo(content::WebContents* opener,
                const gfx::Rect& from,
                const gfx::Rect& to);

// One that is in sight has these `bounds` now. If the person put it there,
// that is where the site's next one goes.
void KeepFloating(content::WebContents* opener,
                  Floating kind,
                  const gfx::Rect& bounds);

// The places from earlier runs. The shell keeps them, and hears of each new
// one as "floating:place".
void SetFloatingPlaces(const base::ListValue& places);

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_FLOATING_H_
