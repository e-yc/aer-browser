// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#ifndef CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_LOGINS_H_
#define CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_LOGINS_H_

#include <string>
#include <vector>

#include "base/functional/callback.h"
#include "base/memory/scoped_refptr.h"
#include "base/memory/weak_ptr.h"
#include "base/values.h"
#include "components/password_manager/core/browser/password_store/password_store_consumer.h"
#include "components/password_manager/core/browser/password_store/stored_credential.h"

class Profile;

namespace password_manager {
class PasswordStoreInterface;
}

namespace aer {

// The logins the browser keeps, as the shell's settings show them: which
// site, which name, and a way to forget one. The passwords themselves never
// leave the browser's own store.
class Logins : public password_manager::PasswordStoreConsumer {
 public:
  using Listed = base::OnceCallback<void(base::Value)>;

  explicit Logins(Profile* profile);
  Logins(const Logins&) = delete;
  Logins& operator=(const Logins&) = delete;
  ~Logins() override;

  void List(Listed done);
  // Forgets the login with this id, then lists what is left.
  void Remove(const std::string& id, Listed done);

  // password_manager::PasswordStoreConsumer:
  void OnGetPasswordStoreResultsOrErrorFrom(
      password_manager::PasswordStoreInterface* store,
      base::expected<std::vector<password_manager::StoredCredential>,
                     password_manager::PasswordStoreBackendError>
          results_or_error) override;

 private:
  scoped_refptr<password_manager::PasswordStoreInterface> store_;
  std::vector<password_manager::StoredCredential> kept_;
  std::vector<Listed> waiting_;
  // Set while a login is waiting to be forgotten once the list is in.
  std::string forgetting_;
  base::WeakPtrFactory<Logins> weak_{this};
};

}  // namespace aer

#endif  // CHROME_BROWSER_UI_VIEWS_FRAME_AER_AER_LOGINS_H_
