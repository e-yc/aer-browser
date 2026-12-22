// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_UI_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_UI_H_

#include "base/files/file_path.h"
#include "content/public/browser/web_ui_controller.h"
#include "content/public/browser/webui_config.h"

namespace aer {

inline constexpr char kShellHost[] = "aer";
inline constexpr char kShellURL[] = "chrome://aer/index.html";

// Whether this window's interface is the Aer shell. Off with --aer-off, which
// leaves the stock Chromium interface for comparison.
bool Enabled();

// The folder the shell's files are read from: --aer-shell=<dir>, or the
// "aer" folder beside the executable.
base::FilePath ShellDir();

// Makes chrome://aer known. Safe to call more than once.
void RegisterShell();

// The page that is the whole interface of an Aer window. Its files are read
// from disk on every request, so the shell can change without a rebuild.
class ShellUI : public content::WebUIController {
 public:
  explicit ShellUI(content::WebUI* web_ui);
  ShellUI(const ShellUI&) = delete;
  ShellUI& operator=(const ShellUI&) = delete;
  ~ShellUI() override;
};

class ShellUIConfig : public content::DefaultWebUIConfig<ShellUI> {
 public:
  ShellUIConfig();
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_UI_H_
