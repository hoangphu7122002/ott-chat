# Where the code lives. Names only — this module has no GitHub provider and
# manages nothing on GitHub.
#
# It exists because the OIDC trust policy has to name the repository allowed to
# assume the CI role, and that name would otherwise be a literal in bootstrap.
# The same reasoning as config/aws: one answer, not one per file.
#
# Deliberately not managing Actions variables from Terraform. Doing so needs a
# GitHub token, which is a credential to store, rotate and protect — spent to
# manage three values that are not secret and change roughly never. See
# scripts/setup-github.sh, which is reproducible without holding anything.
locals {
  organization = "hoangphu7122002"
  repository   = "ott-chat"
}
