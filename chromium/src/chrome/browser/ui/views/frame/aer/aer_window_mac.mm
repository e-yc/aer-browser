// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_window_mac.h"

#import <Cocoa/Cocoa.h>

namespace aer {

void ShowMacWindowButtons(gfx::NativeWindow window, bool shown) {
  NSWindow* const mac_window = window.GetNativeNSWindow();
  for (NSWindowButton kind : {NSWindowCloseButton, NSWindowMiniaturizeButton,
                              NSWindowZoomButton}) {
    NSButton* const button = [mac_window standardWindowButton:kind];
    if (!button || button.hidden != shown) {
      continue;
    }
    button.hidden = !shown;
    if (shown) {
      // They come with the sidebar, which takes as long to come in.
      button.alphaValue = 0;
      [NSAnimationContext runAnimationGroup:^(NSAnimationContext* context) {
        context.duration = 0.17;
        button.animator.alphaValue = 1;
      }];
    }
  }
}

}  // namespace aer
