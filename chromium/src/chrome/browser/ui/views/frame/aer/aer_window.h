// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_H_

// What Chromium's own files ask about Aer's windows. It includes nothing, so
// any of them may include it.
namespace aer {

// Whether this window's interface is the Aer shell. Off with --aer-off, which
// leaves the stock Chromium interface for comparison.
bool Enabled();

// How high the shell's top bar is; on a Mac the window's own buttons sit in
// it. The shell's styles say the same (--bar).
inline constexpr int kBarHeight = 34;

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_H_
