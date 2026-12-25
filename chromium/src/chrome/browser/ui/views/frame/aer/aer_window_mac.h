// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_MAC_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_MAC_H_

#include "ui/gfx/native_ui_types.h"

namespace aer {

// Puts the window's three round buttons away, or brings them back.
void ShowMacWindowButtons(gfx::NativeWindow window, bool shown);

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_MAC_H_
