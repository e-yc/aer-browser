// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_media.h"

#include <algorithm>
#include <cmath>
#include <string_view>
#include <utility>

#include "base/base64.h"
#include "base/functional/bind.h"
#include "base/memory/scoped_refptr.h"
#include "base/strings/utf_string_conversions.h"
#include "base/time/time.h"
#include "chrome/browser/media/webrtc/media_capture_devices_dispatcher.h"
#include "chrome/browser/media/webrtc/media_stream_capture_indicator.h"
#include "content/public/browser/media_session.h"
#include "content/public/browser/web_contents.h"
#include "services/media_session/public/cpp/media_image.h"
#include "services/media_session/public/cpp/media_image_manager.h"
#include "services/media_session/public/cpp/media_metadata.h"
#include "third_party/skia/include/core/SkBitmap.h"
#include "ui/gfx/codec/jpeg_codec.h"
#include "ui/gfx/codec/png_codec.h"

namespace aer {

namespace {

using media_session::mojom::MediaSessionAction;
using SuspendType = media_session::mojom::MediaSession::SuspendType;

// A new song's title, artwork, length and buttons arrive one by one. The first
// starts this wait, and what has come by the end of it is told in one go.
constexpr base::TimeDelta kSettling = base::Milliseconds(50);

// The shell moves the time along by itself between reports, and many sites say
// where they are several times a second, so only a jump is worth telling.
constexpr base::TimeDelta kJump = base::Milliseconds(700);

// Artwork is shown across a sidebar at most, on a screen of double density.
constexpr int kLeastArtwork = 32;
constexpr int kBestArtwork = 384;

struct Named {
  MediaSessionAction action;
  std::string_view name;
};

constexpr Named kActions[] = {
    {MediaSessionAction::kPlay, "play"},
    {MediaSessionAction::kPause, "pause"},
    {MediaSessionAction::kStop, "stop"},
    {MediaSessionAction::kPreviousTrack, "previous-track"},
    {MediaSessionAction::kNextTrack, "next-track"},
    {MediaSessionAction::kSeekBackward, "seek-backward"},
    {MediaSessionAction::kSeekForward, "seek-forward"},
    {MediaSessionAction::kSeekTo, "seek-to"},
    {MediaSessionAction::kScrubTo, "scrub-to"},
    {MediaSessionAction::kSkipAd, "skip-ad"},
    {MediaSessionAction::kEnterPictureInPicture, "enter-picture-in-picture"},
    {MediaSessionAction::kExitPictureInPicture, "exit-picture-in-picture"},
    {MediaSessionAction::kToggleMicrophone, "toggle-microphone"},
    {MediaSessionAction::kToggleCamera, "toggle-camera"},
    {MediaSessionAction::kHangUp, "hang-up"},
    {MediaSessionAction::kPreviousSlide, "previous-slide"},
    {MediaSessionAction::kNextSlide, "next-slide"},
};

// JSON has no infinity, which is how long a live stream is.
void SetSeconds(base::DictValue& report,
                std::string_view key,
                base::TimeDelta time) {
  if (!time.is_inf()) {
    report.Set(key, time.InSecondsF());
  }
}

// Whether someone who was told `was` still knows where `now` is.
bool StillThere(const std::optional<media_session::MediaPosition>& was,
                const std::optional<media_session::MediaPosition>& now) {
  if (!was || !now) {
    return was.has_value() == now.has_value();
  }
  if (was->duration() != now->duration() ||
      was->playback_rate() != now->playback_rate()) {
    return false;
  }
  const base::TimeTicks at = base::TimeTicks::Now();
  const base::TimeDelta expected = was->GetPositionAtTime(at);
  const base::TimeDelta found = now->GetPositionAtTime(at);
  if (expected.is_inf() || found.is_inf()) {
    return expected == found;
  }
  return (expected - found).magnitude() < kJump;
}

}  // namespace

TabMedia::TabMedia(content::WebContents* contents,
                   base::RepeatingClosure changed)
    : content::WebContentsObserver(contents), changed_(std::move(changed)) {
  // A tab taken over from elsewhere may be playing already.
  if (content::MediaSession* session = Session()) {
    MediaSessionCreated(session);
  }
  Look();
}

TabMedia::~TabMedia() = default;

base::Value TabMedia::Report() const {
  if (facts_.empty()) {
    return base::Value();
  }
  base::DictValue report = facts_.Clone();
  if (place_) {
    report.Set("live", place_->duration().is_max());
    SetSeconds(report, "duration", place_->duration());
    SetSeconds(report, "position", place_->GetPosition());
    if (std::isfinite(place_->playback_rate())) {
      report.Set("rate", place_->playback_rate());
    }
  }
  return base::Value(std::move(report));
}

void TabMedia::Act(const std::string& action, std::optional<double> seconds) {
  content::MediaSession* session = Session();
  const auto wanted = std::ranges::find(kActions, action, &Named::name);
  // A button may be pressed as the thing it is for goes away.
  if (!session || wanted == std::ranges::end(kActions) ||
      !std::ranges::contains(session->GetMediaSessionActionsSync(),
                             wanted->action)) {
    return;
  }
  switch (wanted->action) {
    case MediaSessionAction::kPlay:
      session->Resume(SuspendType::kUI);
      break;
    case MediaSessionAction::kPause:
      session->Suspend(SuspendType::kUI);
      break;
    case MediaSessionAction::kStop:
      // A page can offer to stop before it has played anything, and Chromium
      // takes being told to stop then for a mistake of its own.
      if (session->GetMediaSessionInfoSync()->state !=
          media_session::mojom::MediaSessionInfo::SessionState::kInactive) {
        session->Stop(SuspendType::kUI);
      }
      break;
    case MediaSessionAction::kPreviousTrack:
      session->PreviousTrack();
      break;
    case MediaSessionAction::kNextTrack:
      session->NextTrack();
      break;
    case MediaSessionAction::kSeekBackward:
    case MediaSessionAction::kSeekForward: {
      const base::TimeDelta by =
          base::Seconds(seconds.value_or(10)).magnitude();
      // Seeking by nothing is not allowed.
      if (!by.is_zero()) {
        session->Seek(
            wanted->action == MediaSessionAction::kSeekForward ? by : -by);
      }
      break;
    }
    case MediaSessionAction::kSeekTo:
      if (seconds) {
        session->SeekTo(base::Seconds(std::max(0.0, *seconds)));
      }
      break;
    case MediaSessionAction::kScrubTo:
      if (seconds) {
        session->ScrubTo(base::Seconds(std::max(0.0, *seconds)));
      }
      break;
    case MediaSessionAction::kSkipAd:
      session->SkipAd();
      break;
    case MediaSessionAction::kEnterPictureInPicture:
      session->EnterPictureInPicture();
      break;
    case MediaSessionAction::kExitPictureInPicture:
      session->ExitPictureInPicture();
      break;
    case MediaSessionAction::kToggleMicrophone:
      session->ToggleMicrophone();
      break;
    case MediaSessionAction::kToggleCamera:
      session->ToggleCamera();
      break;
    case MediaSessionAction::kHangUp:
      session->HangUp();
      break;
    case MediaSessionAction::kPreviousSlide:
      session->PreviousSlide();
      break;
    case MediaSessionAction::kNextSlide:
      session->NextSlide();
      break;
    default:
      break;
  }
}

void TabMedia::Look() {
  if (!settling_.IsRunning()) {
    settling_.Start(FROM_HERE, kSettling, this, &TabMedia::Settle);
  }
}

void TabMedia::MediaSessionCreated(content::MediaSession* session) {
  if (!receiver_.is_bound()) {
    session->AddObserver(receiver_.BindNewPipeAndPassRemote());
  }
}

void TabMedia::MediaSessionInfoChanged(
    media_session::mojom::MediaSessionInfoPtr info) {
  Look();
}

void TabMedia::MediaSessionMetadataChanged(
    const std::optional<media_session::MediaMetadata>& metadata) {
  Look();
}

void TabMedia::MediaSessionActionsChanged(
    const std::vector<MediaSessionAction>& actions) {
  Look();
}

void TabMedia::MediaSessionImagesChanged(
    const base::flat_map<media_session::mojom::MediaSessionImageType,
                         std::vector<media_session::MediaImage>>& images) {
  std::optional<media_session::MediaImage> best;
  const auto artwork =
      images.find(media_session::mojom::MediaSessionImageType::kArtwork);
  if (artwork != images.end()) {
    best = media_session::MediaImageManager(kLeastArtwork, kBestArtwork)
               .SelectImage(artwork->second);
  }
  const GURL from = best ? best->src : GURL();
  if (from == artwork_from_) {
    return;
  }
  artwork_from_ = from;
  content::MediaSession* session = Session();
  if (!best || !session) {
    artwork_.clear();
    Look();
    return;
  }
  // The last picture stays up until this one is in, so the shell does not
  // blink between songs.
  session->GetMediaImageBitmap(
      *best, kLeastArtwork, kBestArtwork,
      base::BindOnce(&TabMedia::GotArtwork, weak_.GetWeakPtr(), from));
}

void TabMedia::MediaSessionPositionChanged(
    const std::optional<media_session::MediaPosition>& position) {
  Look();
}

content::MediaSession* TabMedia::Session() const {
  return web_contents() ? content::MediaSession::GetIfExists(web_contents())
                        : nullptr;
}

void TabMedia::Settle() {
  base::DictValue facts = Facts();
  std::optional<media_session::MediaPosition> place;
  if (content::MediaSession* session = Session(); session && !facts.empty()) {
    place = session->GetMediaSessionPosition();
  }
  if (facts == facts_ && StillThere(place_, place)) {
    return;
  }
  facts_ = std::move(facts);
  place_ = place;
  changed_.Run();
}

base::DictValue TabMedia::Facts() const {
  base::DictValue facts;
  if (!web_contents()) {
    return facts;
  }

  base::ListValue capturing;
  const scoped_refptr<MediaStreamCaptureIndicator> indicator =
      MediaCaptureDevicesDispatcher::GetInstance()
          ->GetMediaStreamCaptureIndicator();
  if (indicator->IsCapturingAudio(web_contents())) {
    capturing.Append("microphone");
  }
  if (indicator->IsCapturingVideo(web_contents())) {
    capturing.Append("camera");
  }
  if (indicator->IsCapturingTab(web_contents()) ||
      indicator->IsCapturingWindow(web_contents()) ||
      indicator->IsCapturingDisplay(web_contents())) {
    capturing.Append("screen");
  }

  // Many pages set up buttons as they load and never play a thing. Only the
  // buttons of a call say that there is something going on.
  bool something = !capturing.empty();
  if (content::MediaSession* session = Session()) {
    const media_session::mojom::MediaSessionInfoPtr info =
        session->GetMediaSessionInfoSync();
    const bool playing =
        info->playback_state ==
        media_session::mojom::MediaPlaybackState::kPlaying;
    something = something || playing || info->is_controllable;
    facts.Set("playing", playing);
    facts.Set("controllable", info->is_controllable);

    const media_session::MediaMetadata& about =
        session->GetMediaSessionMetadata();
    facts.Set("title", base::UTF16ToUTF8(about.title));
    facts.Set("artist", base::UTF16ToUTF8(about.artist));
    facts.Set("album", base::UTF16ToUTF8(about.album));
    facts.Set("site", base::UTF16ToUTF8(about.source_title));
    facts.Set("artwork", artwork_);

    facts.Set("video",
              info->audio_video_states &&
                  std::ranges::any_of(
                      *info->audio_video_states,
                      [](media_session::mojom::MediaAudioVideoState state) {
                        return state == media_session::mojom::
                                            MediaAudioVideoState::kAudioVideo ||
                               state == media_session::mojom::
                                            MediaAudioVideoState::kVideoOnly;
                      }));
    facts.Set("floating", info->picture_in_picture_state ==
                              media_session::mojom::MediaPictureInPictureState::
                                  kInPictureInPicture);

    base::ListValue can;
    const std::vector<MediaSessionAction> offered =
        session->GetMediaSessionActionsSync();
    for (const Named& known : kActions) {
      if (std::ranges::contains(offered, known.action)) {
        can.Append(known.name);
        something = something ||
                    known.action == MediaSessionAction::kToggleMicrophone ||
                    known.action == MediaSessionAction::kToggleCamera ||
                    known.action == MediaSessionAction::kHangUp;
      }
    }
    facts.Set("can", std::move(can));

    if (info->microphone_state !=
        media_session::mojom::MicrophoneState::kUnknown) {
      facts.Set("microphone",
                info->microphone_state ==
                    media_session::mojom::MicrophoneState::kUnmuted);
    }
    if (info->camera_state != media_session::mojom::CameraState::kUnknown) {
      facts.Set("camera", info->camera_state ==
                              media_session::mojom::CameraState::kTurnedOn);
    }
  }
  if (!something) {
    return base::DictValue();
  }
  facts.Set("capturing", std::move(capturing));
  return facts;
}

void TabMedia::GotArtwork(const GURL& from, const SkBitmap& picture) {
  // The next song may have started while this one's picture was on its way.
  if (from != artwork_from_) {
    return;
  }
  artwork_.clear();
  if (!picture.drawsNothing()) {
    // A photograph is a fraction of the size as a JPEG, which cannot be seen
    // through as some stations' marks are.
    const bool solid = SkBitmap::ComputeIsOpaque(picture);
    const std::optional<std::vector<uint8_t>> encoded =
        solid ? gfx::JPEGCodec::Encode(picture, 88)
              : gfx::PNGCodec::EncodeBGRASkBitmap(picture, false);
    if (encoded) {
      artwork_ = std::string("data:image/") + (solid ? "jpeg" : "png") +
                 ";base64," + base::Base64Encode(*encoded);
    }
  }
  Look();
}

}  // namespace aer
