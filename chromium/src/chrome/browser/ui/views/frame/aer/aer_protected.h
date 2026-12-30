// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PROTECTED_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PROTECTED_H_

#include <memory>
#include <string>

#include "base/functional/callback.h"
#include "base/values.h"
#include "build/build_config.h"
#include "ui/gfx/geometry/size.h"
#include "ui/gfx/native_ui_types.h"
#include "url/gurl.h"

namespace base {
class FilePath;
}

namespace aer {

// A tab's page drawn by the computer's own web engine and not by Chromium. On
// a Mac that engine plays video under Apple's protection (FairPlay), which
// Chromium has no part in, so the services that send such video play there.
// The tab stays one of Chromium's, with an empty page of its own out of
// sight; this is what is seen in its place.
class Protected {
 public:
  // What the tab's row and the address show of it.
  struct Seen {
    GURL url;
    std::string title;
    bool loading = false;
    bool can_go_back = false;
    bool can_go_forward = false;
    bool audible = false;
    bool muted = false;
  };

  // Whether this computer has such an engine.
  static bool Possible();

  // `store` is the folder of the profile the tab belongs to and `space` the
  // name of the space in it that keeps its own logins, if the tab is in one:
  // what is signed in to stays apart for each. `program` is run in every
  // frame of every page, where the page's own programs can neither see nor
  // change it; what it posts comes out through Tell's `said`.
  static std::unique_ptr<Protected> Make(const base::FilePath& store,
                                         const std::string& space,
                                         const std::string& program);

  virtual ~Protected() = default;

  // What a page asks for when it wants a window of its own: the address, and
  // the page the engine has made for it, which stays tied to the one that
  // asked, as a sign-in window has to. With no page it is a link that was
  // followed, and the tab it gets owes that page nothing. False is answered
  // when there is to be no window.
  using Opened =
      base::RepeatingCallback<bool(const GURL&, std::unique_ptr<Protected>)>;

  // Whom it tells: `changed` runs when See() would say something new, `opened`
  // when the page asks for a window of its own, `closed` when it asks to be
  // closed, as a window that a page opened may, and `said` with what the
  // program in the page posts. The page outlasts the shell, so these are
  // given anew by the next.
  virtual void Tell(base::RepeatingClosure changed,
                    Opened opened,
                    base::RepeatingClosure closed,
                    base::RepeatingCallback<void(base::Value)> said) = 0;
  // Another program in place of the one it was made with: for the pages to
  // come, and run in the one that is there.
  virtual void Install(const std::string& program) = 0;

  virtual void Load(const GURL& url) = 0;
  // "back", "forward", "reload", "stop", "toggle-mute", and the clipboard's
  // four.
  virtual void Command(const std::string& command) = 0;
  virtual Seen See() = 0;
  // The pages gone through, as the shell lists a tab's, and going to one.
  virtual base::Value History() = 0;
  virtual void GoToIndex(int index) = 0;
  // The view that goes in the page's place. It lasts as long as this does.
  virtual gfx::NativeView View() = 0;
  virtual void SetRadius(int radius) = 0;
  // How large the page is drawn: 1 is as its site made it.
  virtual void SetZoom(double factor) = 0;
  // "light" or "dark"; anything else is as the computer has it.
  virtual void SetLook(const std::string& look) = 0;
  virtual void Focus() = 0;
  // Looks for words in the page, on from where they were last found or back
  // from there, and says how often they stand in it: none if they do not.
  virtual void Find(const std::string& words,
                    bool forward,
                    base::OnceCallback<void(int)> done) = 0;
  // Ends the looking; `clear` lets go of what was found last.
  virtual void StopFinding(bool clear) = 0;
  // A still picture of the page as data, or nothing. Protected video is not
  // in it: the system leaves that out of every picture. `exact` is for what
  // works in the page by what it sees there: one point of the page is then
  // one point of the picture, nothing is lost in the packing, and it may
  // take longer.
  virtual void Picture(bool exact,
                       base::OnceCallback<void(std::string)> done) = 0;
  // Runs the body of a function in the page and gives what it returned.
  // `apart` runs it where the page's own programs cannot see or change it.
  virtual void Run(const std::string& script,
                   bool apart,
                   base::OnceCallback<void(base::Value)> done) = 0;
  // The same, and says how it went: what it returned under "value", or why
  // there is nothing to return under "error".
  virtual void Ask(const std::string& script,
                   bool apart,
                   base::OnceCallback<void(base::Value)> done) = 0;
  // The same in the frame the program last posted from, which is where
  // something plays.
  virtual void RunWherePosted(const std::string& script,
                              bool apart,
                              base::OnceCallback<void(base::Value)> done) = 0;

  // What follows is for something other than a person at work in the page,
  // as an agent is in a tab of its own.

  // It is at work there, or is done. While it works and the browser's window
  // shows another page, this one stands in a window of its own that nobody
  // sees, `size` large, and goes on as it would in front: it draws, and it
  // takes a press and a key.
  virtual void Attend(bool on, const gfx::Size& size) = 0;
  // Whether a page that asks if something other than a person is at the
  // wheel is told yes.
  virtual void SetDriven(bool driven) = 0;
  // The pointer's button pressed and let go at a place in the page, counted
  // from its top left corner in the page's own measure, `clicks` times over.
  virtual void Press(double x, double y, int clicks) = 0;
  // A key pressed and let go: the keyboard's number for it, what it types
  // with what is held, what it types with nothing held but Shift, and what
  // is held, as the system counts that.
  virtual void Key(int code,
                   const std::string& types,
                   const std::string& plain,
                   int held) = 0;
  // Text put where the page's cursor is, as if it had been typed.
  virtual void Type(const std::string& text) = 0;
};

#if !BUILDFLAG(IS_MAC)
inline bool Protected::Possible() {
  return false;
}
inline std::unique_ptr<Protected> Protected::Make(const base::FilePath& store,
                                                  const std::string& space,
                                                  const std::string& program) {
  return nullptr;
}
#endif

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_PROTECTED_H_
