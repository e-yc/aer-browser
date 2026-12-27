// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_HANDLER_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_HANDLER_H_

#include <map>
#include <memory>
#include <set>
#include <string>
#include <vector>

#include "base/memory/raw_ptr.h"
#include "base/memory/weak_ptr.h"
#include "base/functional/callback.h"
#include "base/values.h"
#include "url/gurl.h"
#include "base/scoped_multi_source_observation.h"
#include "base/scoped_observation.h"
#include "base/memory/scoped_refptr.h"
#include "base/task/cancelable_task_tracker.h"
#include "base/task/sequenced_task_runner.h"
#include "chrome/browser/extensions/extension_action_dispatcher.h"
#include "chrome/browser/ui/tabs/tab_strip_model_observer.h"
#include "components/download/public/common/download_item.h"
#include "components/find_in_page/find_result_observer.h"
#include "components/find_in_page/find_tab_helper.h"
#include "components/history/core/browser/history_types.h"
#include "base/callback_list.h"
#include "base/files/file_path.h"
#include "content/public/browser/download_manager.h"
#include "content/public/browser/host_zoom_map.h"
#include "content/public/browser/render_widget_host_view.h"
#include "content/public/browser/web_ui_message_handler.h"
#include "extensions/browser/extension_registry.h"
#include "extensions/browser/extension_registry_observer.h"
#include "ui/base/page_transition_types.h"
#include "ui/gfx/geometry/point.h"

class Browser;
class BrowserWindowInterface;

namespace content {
struct ContextMenuParams;
class WebContents;
}

namespace extensions {
class Extension;
class ExtensionAction;
}

namespace aer {

class Logins;
class Protected;
class ShellHost;
class TabMedia;

// The engine side of the shell's bridge. Every message is
// [call id, channel, JSON payload]; a call id above zero wants an answer. The
// channel names are the ones the Electron engine uses.
class ShellHandler : public content::WebUIMessageHandler,
                     public TabStripModelObserver,
                     public find_in_page::FindResultObserver,
                     public content::DownloadManager::Observer,
                     public download::DownloadItem::Observer,
                     public extensions::ExtensionActionDispatcher::Observer,
                     public extensions::ExtensionRegistryObserver {
 public:
  ShellHandler();
  ShellHandler(const ShellHandler&) = delete;
  ShellHandler& operator=(const ShellHandler&) = delete;
  ~ShellHandler() override;

  // The handler of the shell in `browser`'s window, if it is up.
  static ShellHandler* For(BrowserWindowInterface* browser);

  void Emit(const std::string& channel, base::Value payload);

  // The page floating over the active one, if there is one.
  content::WebContents* Peek();

  // A right-click on one of this window's pages.
  bool PageMenu(content::WebContents* contents,
                const content::ContextMenuParams& params);
  // The second page of a split was clicked into.
  void CompanionFocused();
  // A site's request for a permission, put to the person.
  std::string AskPermission(content::WebContents* contents,
                            const std::string& what,
                            base::OnceCallback<void(bool)> answer);
  bool Holds(content::WebContents* contents) { return !IdOf(contents).empty(); }
  // Whether a link followed in this tab should open as a peek; if so the
  // shell has been told to open it.
  bool PeekInstead(content::WebContents* contents, const GURL& url);
  // Whether the page this tab is setting out for is on a site that plays
  // protected video, which the computer's own engine is to draw. If so that
  // has been set going, and Chromium is to leave the page alone.
  bool ProtectInstead(content::WebContents* contents,
                      const GURL& url,
                      ui::PageTransition how);
  // Makes the page in front larger (1), smaller (-1) or as its site made it
  // (0), if it is one the computer's own engine draws; false if it is not.
  bool ZoomFront(int way);
  // Chromium wants to ask whether to keep the login just used in the page in
  // front; the shell asks instead.
  void OfferLogin(content::WebContents* contents);

  // content::WebUIMessageHandler:
  void RegisterMessages() override;
  void OnJavascriptDisallowed() override;

  // TabStripModelObserver:
  void OnTabStripModelChanged(TabStripModel* model,
                              const TabStripModelChange& change,
                              const TabStripSelectionChange& selection) override;
  void OnTabChanged(tabs::TabHandle tab, TabChangeType change_type) override;
  void OnTabAudioChanged(tabs::TabInterface* tab) override;

  // find_in_page::FindResultObserver:
  void OnFindResultAvailable(content::WebContents* contents) override;
  void OnFindTabHelperDestroyed(find_in_page::FindTabHelper* helper) override;

  // content::DownloadManager::Observer:
  void OnDownloadCreated(content::DownloadManager* manager,
                         download::DownloadItem* item) override;
  void ManagerGoingDown(content::DownloadManager* manager) override;

  // download::DownloadItem::Observer:
  void OnDownloadUpdated(download::DownloadItem* item) override;
  void OnDownloadDestroyed(download::DownloadItem* item) override;

  // extensions::ExtensionActionDispatcher::Observer:
  void OnExtensionActionUpdated(
      extensions::ExtensionAction* extension_action,
      content::WebContents* web_contents,
      content::BrowserContext* browser_context) override;
  void OnShuttingDown() override;

  // extensions::ExtensionRegistryObserver:
  void OnExtensionLoaded(content::BrowserContext* browser_context,
                         const extensions::Extension* extension) override;
  void OnExtensionUnloaded(content::BrowserContext* browser_context,
                           const extensions::Extension* extension,
                           extensions::UnloadedExtensionReason reason) override;
  void OnShutdown(extensions::ExtensionRegistry* registry) override;

 private:
  void EnsureAnchor();
  void SearchWith(const std::string& engine, bool retry);
  void Keep(const std::string& id, content::WebContents* contents);
  void Drop(const std::string& id);
  // Tells the shell of a tab it did not open itself, or has open from before.
  void TellAdopted(content::WebContents* contents, bool active);
  // Puts a question that waits for an answer before the person.
  void Ask(const std::string& ask);
  // Tells the shell what a tab is playing now.
  void MediaChanged(const std::string& id);
  void GotHistory(int call, history::QueryResults results);
  // The sites gone to most, and then the mark of each.
  void GotTop(int call, history::MostVisitedURLList pages);
  void GotTopMarks(int call, std::vector<base::DictValue> sites);
  void OnMessage(const base::ListValue& args);
  base::Value Handle(const std::string& channel,
                     const base::Value& payload,
                     int call,
                     bool* later);
  void Reply(int call, base::Value value);

  ShellHost* host();
  BrowserWindowInterface* browser();
  content::WebContents* Find(const std::string& id);
  std::string IdOf(content::WebContents* contents);
  void Report(content::WebContents* contents);
  base::Value HistoryOf(const std::string& id);
  // `how` says whether the page was asked for by name or come to by a link.
  // And `may_hand_over` whether the tab may be the other engine's from the
  // start, if its site is one of those.
  void Load(const std::string& id,
            const std::string* url,
            int index,
            ui::PageTransition how = ui::PAGE_TRANSITION_TYPED,
            bool may_hand_over = true);
  void Froze(int call, const content::CopyFromSurfaceResult& result);
  // Hands a tab's page to the computer's own engine, at that address, and
  // takes it back for Chromium. See Protected.
  // `how` says whether the page was asked for by name or come to by a link,
  // for the history.
  bool Protect(const std::string& id,
               const GURL& url,
               ui::PageTransition how = ui::PAGE_TRANSITION_LINK);
  void ProtectUnlessDone(const std::string& id,
                         const GURL& url,
                         ui::PageTransition how);
  void Unprotect(const std::string& id);
  // The site of the shell's list that address is on, if it is on one; and
  // that site if this tab's page may go over for it, shown as it is now.
  const std::string* Listed(const GURL& url) const;
  const std::string* HandsOver(content::WebContents* contents, const GURL& url);
  // Gives a tab back to Chromium at the address it stands at.
  void GiveBack(const std::string& id);
  // Looks at every tab again: which engine its site says, it gets.
  void Reconsider();
  void ReconsiderSoon();
  // Has that engine's page tell this shell, of the tab by that id.
  void Listen(const std::string& id, Protected* page);
  void ProtectedChanged(const std::string& id);
  bool ProtectedOpened(const std::string& id,
                       const GURL& url,
                       std::unique_ptr<Protected> made);
  void ProtectedClosed(const std::string& id);
  void LeaveProtected(const std::string& id, bool forward, int tries);
  void ProtectedSaid(const std::string& id, base::Value said);
  void ProtectedActed(const std::string& id, base::Value said);
  void ProtectedFound(const std::string& id,
                      const std::string& sought,
                      bool forward,
                      int often);
  void SizeProtected(content::WebContents* contents);
  void GotPicture(int call, std::string picture);
  // Puts the page of the tab in front in the page's place, whichever engine
  // draws it.
  void ShowFront();
  // The extensions the person has, and the buttons they put in the top bar.
  base::Value ExtensionList();
  void ActionsChanged();
  void SendActions();
  std::string ActionIcon(const extensions::Extension& extension,
                         extensions::ExtensionAction* action);
  void GotActionIcon(const std::string& key, std::string data);
  void ZoomChanged(const content::HostZoomMap::ZoomLevelChange& change);
  // The blocker of ads and trackers Aer comes with: an extension loaded from
  // the folder --aer-blocker names, switched on and off by a setting.
  bool IsBlocker(const extensions::Extension& extension) const;
  void ApplyBlocking();

  bool observing_ = false;
  // Where the last right-click was, for the menu's commands about that spot.
  gfx::Point menu_point_;
  // The pinned tabs, by the shell's ids, and whether their links peek.
  std::set<std::string> pinned_;
  bool peeks_ = true;
  bool creating_ = false;
  bool actions_due_ = false;
  base::CallbackListSubscription zoom_;
  base::FilePath blocker_;
  bool blocking_ = true;
  std::unique_ptr<Logins> logins_;
  // Offers to keep a login that are waiting for an answer: the tab each is for.
  std::map<std::string, base::WeakPtr<content::WebContents>> login_offers_;
  // Tabs that live in a profile of their own, by the shell's ids: a space
  // that keeps its own logins.
  std::map<std::string, std::string> partitions_;
  std::map<std::string, raw_ptr<content::WebContents>> tabs_;
  // The sites the computer's own engine draws by itself, as the shell names
  // them; the tabs the person took back from it, each with the site it was
  // on, which stay Chromium's while they stay there; and the tab whose page
  // by that engine is the one in the window now.
  std::vector<std::string> protected_sites_;
  std::map<std::string, std::string> taken_back_;
  // For a tab taken back while Chromium's page stood at the mark: which of
  // its pages that was.
  std::map<std::string, int> left_marks_;
  std::string shown_;
  int page_radius_ = 12;
  // Light, dark or as the computer has it, as the shell last said.
  std::string look_;
  // What each of them is playing, by the same ids.
  std::map<std::string, std::unique_ptr<TabMedia>> media_;
  // Histories of tabs that are asleep, as the session file gave them.
  raw_ptr<content::WebContents> anchor_ = nullptr;
  scoped_refptr<base::SequencedTaskRunner> writer_;
  base::DictValue stored_;
  // Site icons already turned into data, by the icon's address.
  std::map<std::string, std::string> icons_;
  base::CancelableTaskTracker tracker_;
  base::ScopedMultiSourceObservation<find_in_page::FindTabHelper,
                                     find_in_page::FindResultObserver>
      finds_{this};
  base::ScopedObservation<content::DownloadManager,
                          content::DownloadManager::Observer>
      downloads_{this};
  base::ScopedMultiSourceObservation<download::DownloadItem,
                                     download::DownloadItem::Observer>
      items_{this};
  base::ScopedObservation<extensions::ExtensionActionDispatcher,
                          extensions::ExtensionActionDispatcher::Observer>
      actions_{this};
  base::ScopedObservation<extensions::ExtensionRegistry,
                          extensions::ExtensionRegistryObserver>
      extensions_{this};
  base::WeakPtrFactory<ShellHandler> weak_{this};
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_SHELL_HANDLER_H_
