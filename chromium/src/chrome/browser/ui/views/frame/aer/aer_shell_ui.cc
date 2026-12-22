// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_shell_ui.h"

#include <memory>
#include <string>
#include <utility>

#include "base/command_line.h"
#include "base/files/file_util.h"
#include "base/functional/bind.h"
#include "base/memory/ref_counted_memory.h"
#include "base/path_service.h"
#include "base/strings/string_util.h"
#include "base/task/thread_pool.h"
#include "chrome/browser/ui/views/frame/aer/aer_shell_handler.h"
#include "content/public/browser/url_data_source.h"
#include "content/public/browser/web_contents.h"
#include "content/public/browser/web_ui.h"
#include "content/public/browser/webui_config_map.h"
#include "content/public/common/url_constants.h"
#include "url/gurl.h"

namespace aer {

namespace {

scoped_refptr<base::RefCountedMemory> ReadShellFile(base::FilePath file) {
  std::string data;
  if (!base::ReadFileToString(file, &data)) {
    return nullptr;
  }
  return base::MakeRefCounted<base::RefCountedString>(std::move(data));
}

class ShellSource : public content::URLDataSource {
 public:
  ShellSource() = default;

  std::string GetSource() override { return kShellHost; }

  void StartDataRequest(const GURL& url,
                        const content::WebContents::Getter& wc_getter,
                        GotDataCallback callback) override {
    std::string path = content::URLDataSource::URLToRequestPath(url);
    size_t cut = path.find_first_of("?#");
    if (cut != std::string::npos) {
      path.resize(cut);
    }
    if (path.empty()) {
      path = "index.html";
    }
    // Only plain names inside the shell folder.
    if (path.find("..") != std::string::npos || path.find(':') != std::string::npos) {
      std::move(callback).Run(nullptr);
      return;
    }
    base::ThreadPool::PostTaskAndReplyWithResult(
        FROM_HERE, {base::MayBlock(), base::TaskPriority::USER_BLOCKING},
        base::BindOnce(&ReadShellFile, ShellDir().AppendASCII(path)),
        std::move(callback));
  }

  std::string GetMimeType(const GURL& url) override {
    const std::string path(url.path());
    auto ends = [&](const char* suffix) {
      return base::EndsWith(path, suffix, base::CompareCase::INSENSITIVE_ASCII);
    };
    if (ends(".js")) return "text/javascript";
    if (ends(".css")) return "text/css";
    if (ends(".woff2")) return "font/woff2";
    if (ends(".svg")) return "image/svg+xml";
    if (ends(".png")) return "image/png";
    if (ends(".json") || ends(".map")) return "application/json";
    return "text/html";
  }

  bool AllowCaching() override { return false; }
  // The shell's own page states its policy.
  bool ShouldAddContentSecurityPolicy() override { return false; }
};

}  // namespace

bool Enabled() {
  static const bool enabled =
      !base::CommandLine::ForCurrentProcess()->HasSwitch("aer-off");
  return enabled;
}

base::FilePath ShellDir() {
  const base::CommandLine* line = base::CommandLine::ForCurrentProcess();
  if (line->HasSwitch("aer-shell")) {
    return line->GetSwitchValuePath("aer-shell");
  }
  base::FilePath dir;
  base::PathService::Get(base::DIR_EXE, &dir);
  return dir.AppendASCII("aer");
}

void RegisterShell() {
  static bool done = false;
  if (done) {
    return;
  }
  done = true;
  content::WebUIConfigMap::GetInstance().AddWebUIConfig(
      std::make_unique<ShellUIConfig>());
}

ShellUI::ShellUI(content::WebUI* web_ui) : content::WebUIController(web_ui) {
  content::URLDataSource::Add(web_ui->GetWebContents()->GetBrowserContext(),
                              std::make_unique<ShellSource>());
  web_ui->AddMessageHandler(std::make_unique<ShellHandler>());
}

ShellUI::~ShellUI() = default;

ShellUIConfig::ShellUIConfig()
    : DefaultWebUIConfig(content::kChromeUIScheme, kShellHost) {}

}  // namespace aer
