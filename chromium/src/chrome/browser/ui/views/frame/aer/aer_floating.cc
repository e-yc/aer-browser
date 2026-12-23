// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_floating.h"

#include <cstdint>
#include <map>
#include <memory>
#include <optional>
#include <set>
#include <string>
#include <string_view>
#include <utility>

#include "base/functional/bind.h"
#include "base/location.h"
#include "base/no_destructor.h"
#include "base/strings/string_number_conversions.h"
#include "base/strings/string_util.h"
#include "base/supports_user_data.h"
#include "base/task/sequenced_task_runner.h"
#include "base/time/time.h"
#include "chrome/browser/picture_in_picture/picture_in_picture_window_manager.h"
#include "chrome/browser/ui/views/frame/aer/aer_float_place.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_host.h"
#include "content/public/browser/browser_context.h"
#include "content/public/browser/web_contents.h"
#include "ui/display/display.h"
#include "ui/display/screen.h"
#include "ui/display/types/display_constants.h"
#include "url/gurl.h"

namespace aer {

namespace {

const char kVideoKey[] = "aer-floating-video";
const char kPageKey[] = "aer-floating-page";
// Told once the window has come to rest, not at every step of a drag.
constexpr base::TimeDelta kRest = base::Milliseconds(400);

using Key = std::pair<std::string, Floating>;

struct Known {
  FloatPlace place;
  // The size the page had asked for when the person gave it that one.
  gfx::Size asked;
  // The screen it was on, if that was another than the browser's.
  int64_t screen = display::kInvalidDisplayId;

  friend bool operator==(const Known&, const Known&) = default;
};

std::map<Key, Known>& Places() {
  static base::NoDestructor<std::map<Key, Known>> places;
  return *places;
}

// What is known of a window in sight, kept with the page it belongs to. The
// page can be at another site by the time the window goes.
struct Open : public base::SupportsUserData::Data {
  Key of;
  gfx::Size asked;
  int64_t home = display::kInvalidDisplayId;
  // Where it was put, and what the person has done to it since.
  gfx::Rect placed;
  bool moved = false;
  bool sized = false;
};

const void* KeyOf(Floating kind) {
  return kind == Floating::kVideo ? kVideoKey : kPageKey;
}

Open* OpenOf(content::WebContents* opener, Floating kind) {
  return opener ? static_cast<Open*>(opener->GetUserData(KeyOf(kind)))
                : nullptr;
}

std::string SiteOf(content::WebContents* contents) {
  const GURL& url = contents->GetLastCommittedURL();
  const std::string_view host = url.host();
  return std::string(base::RemovePrefix(host, "www.").value_or(host));
}

std::set<Key>& Due() {
  static base::NoDestructor<std::set<Key>> due;
  return *due;
}

void Tell() {
  for (const Key& key : std::exchange(Due(), {})) {
    const auto known = Places().find(key);
    if (known == Places().end()) {
      continue;
    }
    const auto& [place, asked, screen] = known->second;
    base::DictValue dict;
    dict.Set("site", key.first);
    dict.Set("kind", key.second == Floating::kVideo ? "video" : "page");
    dict.Set("right", place.right);
    dict.Set("bottom", place.bottom);
    dict.Set("x", place.inset.x());
    dict.Set("y", place.inset.y());
    if (!place.size.IsEmpty()) {
      dict.Set("width", place.size.width());
      dict.Set("height", place.size.height());
    }
    if (!asked.IsEmpty()) {
      dict.Set("askedWidth", asked.width());
      dict.Set("askedHeight", asked.height());
    }
    if (screen != display::kInvalidDisplayId) {
      dict.Set("screen", base::NumberToString(screen));
    }
    TellShells("floating:place", base::Value(std::move(dict)));
  }
}

}  // namespace

void PlaceFloating(content::WebContents* opener,
                   Floating kind,
                   const gfx::Size& shape,
                   const gfx::Size& smallest,
                   gfx::Rect* bounds) {
  if (!opener) {
    return;
  }
  const std::string site = SiteOf(opener);
  if (site.empty()) {
    opener->RemoveUserData(KeyOf(kind));
    return;
  }
  display::Display screen = display::Screen::Get()->GetDisplayNearestWindow(
      opener->GetTopLevelNativeWindow());
  auto open = std::make_unique<Open>();
  open->of = {site, kind};
  open->asked = kind == Floating::kPage ? shape : gfx::Size();
  open->home = screen.id();

  const auto known = Places().find(open->of);
  if (known != Places().end()) {
    const auto& [place, asked, away] = known->second;
    // A screen that is no longer there leaves this one as it is.
    if (away != display::kInvalidDisplayId) {
      display::Screen::Get()->GetDisplayWithDisplayId(away, &screen);
    }
    const gfx::Rect area = screen.work_area();
    gfx::Size size = bounds->size();
    if (!place.size.IsEmpty() && kind == Floating::kVideo && !shape.IsEmpty()) {
      // Chromium lets a video take up this much of a screen at most.
      gfx::Size largest = gfx::ScaleToFlooredSize(area.size(), 0.8f);
      largest.SetToMax(smallest);
      size = FitVideo(place.size, shape, smallest, largest);
    } else if (!place.size.IsEmpty() && kind == Floating::kPage &&
               (shape.IsEmpty() || shape == asked)) {
      size = place.size;
      size.SetToMax(smallest);
    }
    // The size of a screen can be missing for a moment while it changes.
    if (!area.IsEmpty()) {
      *bounds = RecallFloat(place, size, area);
    }
  }
  open->placed = *bounds;
  opener->SetUserData(KeyOf(kind), std::move(open));
}

void RefitVideo(content::WebContents* opener,
                const gfx::Rect& from,
                const gfx::Rect& to) {
  Open* open = OpenOf(opener, Floating::kVideo);
  if (!open) {
    return;
  }
  if (SameSpot(from, open->placed)) {
    open->placed.set_origin(to.origin());
  }
  if (SameSize(from, open->placed)) {
    open->placed.set_size(to.size());
  }
}

void KeepFloating(content::WebContents* opener,
                  Floating kind,
                  const gfx::Rect& bounds) {
  Open* open = OpenOf(opener, kind);
  // Nothing of a private window is written down. And Chromium may have pushed
  // it aside to keep something else in view.
  if (!open || bounds.IsEmpty() ||
      opener->GetBrowserContext()->IsOffTheRecord() ||
      PictureInPictureWindowManager::GetInstance()
          ->IsPictureInPictureForceTucked()) {
    return;
  }
  open->sized |= !SameSize(bounds, open->placed);
  open->moved |= open->sized || !SameSpot(bounds, open->placed);
  if (!open->moved) {
    return;
  }
  const display::Display screen =
      display::Screen::Get()->GetDisplayMatching(bounds);
  auto [entry, fresh] = Places().try_emplace(open->of);
  Known now;
  now.place = NoteFloat(bounds, screen.work_area());
  now.screen =
      screen.id() == open->home ? display::kInvalidDisplayId : screen.id();
  if (open->sized) {
    now.asked = open->asked;
  } else {
    // Only moved: a size from an earlier time still holds.
    now.place.size = entry->second.place.size;
    now.asked = entry->second.asked;
  }
  if (!fresh && now == entry->second) {
    return;
  }
  entry->second = now;
  if (Due().empty()) {
    base::SequencedTaskRunner::GetCurrentDefault()->PostDelayedTask(
        FROM_HERE, base::BindOnce(&Tell), kRest);
  }
  Due().insert(open->of);
}

void SetFloatingPlaces(const base::ListValue& places) {
  Places().clear();
  for (const base::Value& entry : places) {
    const base::DictValue* dict = entry.GetIfDict();
    const std::string* site = dict ? dict->FindString("site") : nullptr;
    const std::string* kind = dict ? dict->FindString("kind") : nullptr;
    if (!site || site->empty() || !kind) {
      continue;
    }
    const auto number = [&](std::string_view name) {
      return dict->FindInt(name).value_or(0);
    };
    Known known;
    known.place.right = dict->FindBool("right").value_or(true);
    known.place.bottom = dict->FindBool("bottom").value_or(true);
    known.place.inset = gfx::Vector2d(number("x"), number("y"));
    known.place.size = gfx::Size(number("width"), number("height"));
    known.asked = gfx::Size(number("askedWidth"), number("askedHeight"));
    if (const std::string* screen = dict->FindString("screen")) {
      base::StringToInt64(*screen, &known.screen);
    }
    Places()[{*site, *kind == "page" ? Floating::kPage : Floating::kVideo}] =
        known;
  }
}

}  // namespace aer
