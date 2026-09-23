# Naming, in one place.
#
# A config module holds values and returns them; it creates nothing. Every root
# reads these instead of repeating a literal, so "what is this project called"
# and "what do its resources start with" have one answer rather than one per
# file — which is how a resource ends up unprefixed in a shared account.
locals {
  stack_name = "ott-chat"

  # AGENTS.md rule 18. The account is shared with older projects, so an
  # unprefixed name collides with something that is not ours.
  resource_prefix = "ott"
}
