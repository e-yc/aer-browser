// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_HOST_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_HOST_H_

#include <string>

#include "base/functional/callback_forward.h"

#include "ui/gfx/geometry/point.h"
#include "ui/gfx/geometry/rect.h"
#include "ui/gfx/native_ui_types.h"

class Browser;
class BrowserWindowInterface;

namespace base {
class Value;
}

namespace content {
struct ContextMenuParams;
class NavigationThrottleRegistry;
class WebContents;
}

namespace gfx {
class ImageSkia;
}

namespace views {
class View;
}

namespace aer {

// What the window offers the shell's engine. The window implements this and
// ties it to the shell's page; the engine finds it from that page.
class ShellHost {
 public:
  virtual ~ShellHost() = default;

  virtual BrowserWindowInterface* GetAerBrowser() = 0;
  // Where the active page sits, in the window's client coordinates.
  virtual void SetPageBounds(const gfx::Rect& bounds) = 0;
  virtual gfx::Rect GetPageBounds() = 0;
  // Hidden while the shell draws over the page's place.
  virtual void SetPageHidden(bool hidden) = 0;
  // How round the page's corners are.
  virtual void SetPageRadius(int radius) = 0;
  // How round the window's own are, while it does not fill the screen.
  virtual int GetWindowCorner() = 0;
  // A Mac's three window buttons, which go away with the bar they stand in.
  // Elsewhere the shell draws its own.
  virtual void ShowWindowButtons(bool shown) = 0;
  // Where the pointer is, in the window's client coordinates. The shell is not
  // told of it by itself over the places that move the window.
  virtual gfx::Point GetPointer() = 0;
  // A few words over the page, as the shell has drawn them, at `bounds` in the
  // window's client coordinates. An empty picture puts them away.
  virtual void FloatNote(const gfx::ImageSkia& picture,
                         const gfx::Rect& bounds) = 0;
  // A second tab shown beside the active one, or none when `contents` is null.
  virtual void SetCompanion(content::WebContents* contents,
                            const gfx::Rect& bounds) = 0;
  virtual content::WebContents* GetCompanion() = 0;
  // A tab floating over the page as a peek, or none when `contents` is null.
  virtual void SetGlance(content::WebContents* contents,
                         const gfx::Rect& bounds) = 0;
  virtual content::WebContents* GetGlance() = 0;
  // The view of the computer's own web engine that stands in the page's place
  // while the tab in front is drawn by it (see Protected), or none.
  virtual void SetProtected(gfx::NativeView view) = 0;
  // A view standing at `bounds` (client coordinates) for a native bubble,
  // such as an extension's popup, to hang from.
  virtual views::View* AnchorAt(const gfx::Rect& bounds) = 0;
  // How the sidebar stands ("shown", "compact" or "peek") and which side of
  // the window it is on, so the pointer reaching the page's edge on that side
  // can call it out.
  virtual void SetSidebar(const std::string& mode) = 0;
  virtual void SetSidebarRight(bool right) = 0;

  static void Attach(content::WebContents* shell, ShellHost* host);
  static ShellHost* For(content::WebContents* shell);
};

// A named action from the window (a keyboard shortcut) for the shell of
// `browser`. Returns false when that window has no shell.
bool SendShortcut(BrowserWindowInterface* browser, const std::string& name);

// Maps a browser command to the shell's shortcut for it and sends it. Returns
// true when the shell took the command.
bool HandleCommand(BrowserWindowInterface* browser, int command_id);

// Whether the shell of `browser` answers that command. It always can, also
// while Chromium itself has nothing to do it with. A Mac's menu asks this
// before it passes a key on.
bool AnswersCommand(BrowserWindowInterface* browser, int command_id);

// Takes the full screen back from the page that has it, because the shell has
// something to show, which that page would cover. A window the person made
// full screen themselves stays so.
void LeaveFullscreen(BrowserWindowInterface* browser);

// The page floating over the active one as a peek, if there is one. It is the
// page in front, so it is the one that may take the full screen.
content::WebContents* PeekIn(BrowserWindowInterface* browser);

// Hands a right-click on a page to the shell, which draws the menu. Returns
// false when the page is not a tab of an Aer window.
bool ShowPageMenu(content::WebContents* contents,
                  const content::ContextMenuParams& params);

// Whether the page is a tab of an Aer window.
bool IsAerTab(content::WebContents* contents);

// Puts a site's request for a permission to the person, in the shell. `what`
// is the shell's word for it. Returns an id to cancel the question with.
std::string AskPermission(content::WebContents* contents,
                          const std::string& what,
                          base::OnceCallback<void(bool)> answer);
void CancelPermission(const std::string& ask);

// Chromium is about to ask whether to keep the login just used in this page.
// Returns true when the page is a tab of an Aer window, whose shell asks
// instead.
bool OfferLogin(content::WebContents* contents);

// Something every window's shell is told, on one of the bridge's channels.
void TellShells(const std::string& channel, const base::Value& payload);

// Lets Aer turn a link followed out of a pinned tab into a peek.
void AddGlanceThrottle(content::NavigationThrottleRegistry& registry);

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_HOST_H_
