// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_MEDIA_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_MEDIA_H_

#include <optional>
#include <string>
#include <vector>

#include "base/containers/flat_map.h"
#include "base/functional/callback.h"
#include "base/memory/weak_ptr.h"
#include "base/timer/timer.h"
#include "base/values.h"
#include "content/public/browser/web_contents_observer.h"
#include "mojo/public/cpp/bindings/receiver.h"
#include "services/media_session/public/cpp/media_position.h"
#include "services/media_session/public/mojom/media_session.mojom.h"
#include "url/gurl.h"

class SkBitmap;

namespace content {
class MediaSession;
class WebContents;
}

namespace aer {

// What one tab is playing, or the call it is in. Chromium keeps a media
// session for any page that has either, whatever the site; this tells the
// shell what is in it and passes the shell's buttons back.
//
// It says what is so and leaves what to make of it to the shell, which can be
// changed without building the browser again.
class TabMedia : public content::WebContentsObserver,
                 public media_session::mojom::MediaSessionObserver {
 public:
  // `changed` is called whenever Report() has something new to say.
  TabMedia(content::WebContents* contents, base::RepeatingClosure changed);
  TabMedia(const TabMedia&) = delete;
  TabMedia& operator=(const TabMedia&) = delete;
  ~TabMedia() override;

  // Null when nothing is playing, paused or being captured. A page that only
  // listens or films may have no session, and then only "capturing" is there:
  //   playing, controllable   a call plays but cannot be paused, so it is not
  //                           controllable; nor is a sound of a few seconds
  //   title, artist, album, site, artwork (as data, or empty)
  //   video, floating         has a picture; is in a window of its own
  //   can                     the actions Act() would take now
  //   microphone, camera      on or off, for a page that says
  //   capturing               which of "microphone", "camera" and "screen" the
  //                           page has open, whatever it says
  //   position, duration, rate, live
  //                           in seconds as of now; no duration when live
  base::Value Report() const;
  // Does one of the things listed under "can". `seconds` is the place to go to
  // for seek-to and scrub-to, and how far for seek-backward and seek-forward.
  void Act(const std::string& action, std::optional<double> seconds);
  // Looks again. What a page captures is not the session's to tell.
  void Look();

 private:
  // content::WebContentsObserver:
  void MediaSessionCreated(content::MediaSession* session) override;

  // media_session::mojom::MediaSessionObserver:
  void MediaSessionInfoChanged(
      media_session::mojom::MediaSessionInfoPtr info) override;
  void MediaSessionMetadataChanged(
      const std::optional<media_session::MediaMetadata>& metadata) override;
  void MediaSessionActionsChanged(
      const std::vector<media_session::mojom::MediaSessionAction>& actions)
      override;
  void MediaSessionImagesChanged(
      const base::flat_map<media_session::mojom::MediaSessionImageType,
                           std::vector<media_session::MediaImage>>& images)
      override;
  void MediaSessionPositionChanged(
      const std::optional<media_session::MediaPosition>& position) override;

  // The page's session, if it has ever needed one.
  content::MediaSession* Session() const;
  void Settle();
  base::DictValue Facts() const;
  void GotArtwork(const GURL& from, const SkBitmap& picture);

  base::RepeatingClosure changed_;
  // As last reported; how far along it was is kept apart, because that moves
  // by itself.
  base::DictValue facts_;
  std::optional<media_session::MediaPosition> place_;
  // The artwork's address, and the picture once it is in.
  GURL artwork_from_;
  std::string artwork_;
  base::OneShotTimer settling_;
  mojo::Receiver<media_session::mojom::MediaSessionObserver> receiver_{this};
  base::WeakPtrFactory<TabMedia> weak_{this};
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_MEDIA_H_
