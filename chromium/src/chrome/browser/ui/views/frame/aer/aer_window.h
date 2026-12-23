// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_H_

class BrowserWindowInterface;
class Profile;

// What Chromium's own files ask about Aer's windows. It includes nothing, so
// any of them may include it.
namespace aer {

// Whether this browser is Aer. Off with --aer-off, which leaves the stock
// Chromium interface for comparison.
bool Enabled();

// Whether a window that is being made is to have the shell. What is open is
// written down once, and what belongs to it (terminals, the agent, the cards)
// is there once, so a profile has one such window at a time. Another one has
// Chromium's own interface, and so does a private one, of which nothing may be
// written down.
bool GetsShell(BrowserWindowInterface* browser);

// The window of that profile that has the shell, while it is open.
BrowserWindowInterface* ShellWindow(Profile* profile);

// How high the shell's top bar is; on a Mac the window's own buttons sit in
// it. The shell's styles say the same (--bar).
inline constexpr int kBarHeight = 34;

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_WINDOW_H_
