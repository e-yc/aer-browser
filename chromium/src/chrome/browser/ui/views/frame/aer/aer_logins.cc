// Copyright 2026 The Aer Authors
// Use of this source code is governed by a BSD-style license that can be
// found in the LICENSE file.

#include "chrome/browser/ui/views/frame/aer/aer_logins.h"

#include <utility>

#include "base/location.h"
#include "base/strings/utf_string_conversions.h"
#include "chrome/browser/password_manager/factories/profile_password_store_factory.h"
#include "chrome/browser/profiles/profile.h"
#include "components/keyed_service/core/service_access_type.h"
#include "components/password_manager/core/browser/password_store/password_store_interface.h"
#include "url/gurl.h"

namespace aer {

namespace {

// What the shell knows a login by: its site and its name.
std::string IdOf(const password_manager::StoredCredential& login) {
  return login.signon_realm + " " + base::UTF16ToUTF8(login.username_value);
}

}  // namespace

Logins::Logins(Profile* profile)
    : store_(ProfilePasswordStoreFactory::GetForProfile(
          profile, ServiceAccessType::EXPLICIT_ACCESS)) {}

Logins::~Logins() = default;

void Logins::List(Listed done) {
  if (!store_) {
    std::move(done).Run(base::Value(base::ListValue()));
    return;
  }
  waiting_.push_back(std::move(done));
  if (waiting_.size() == 1) {
    store_->GetAutofillableLogins(weak_.GetWeakPtr());
  }
}

void Logins::Remove(const std::string& id, Listed done) {
  // Asked for first, so the login to forget is found among what is kept now.
  forgetting_ = id;
  List(std::move(done));
}

void Logins::OnGetPasswordStoreResultsOrErrorFrom(
    password_manager::PasswordStoreInterface* store,
    base::expected<std::vector<password_manager::StoredCredential>,
                   password_manager::PasswordStoreBackendError>
        results_or_error) {
  kept_.clear();
  if (results_or_error.has_value()) {
    kept_ = std::move(results_or_error.value());
  }
  if (!forgetting_.empty()) {
    const std::string id = std::exchange(forgetting_, std::string());
    for (const password_manager::StoredCredential& login : kept_) {
      if (IdOf(login) == id) {
        store_->RemoveLogin(FROM_HERE, login);
      }
    }
    // The store works through what it is asked in order, so this list comes
    // after the forgetting.
    store_->GetAutofillableLogins(weak_.GetWeakPtr());
    return;
  }
  base::ListValue list;
  for (const password_manager::StoredCredential& login : kept_) {
    base::DictValue item;
    item.Set("id", IdOf(login));
    item.Set("host", GURL(login.signon_realm).GetHost());
    item.Set("user", base::UTF16ToUTF8(login.username_value));
    list.Append(std::move(item));
  }
  std::vector<Listed> waiting = std::move(waiting_);
  waiting_.clear();
  for (Listed& done : waiting) {
    std::move(done).Run(base::Value(list.Clone()));
  }
}

}  // namespace aer
