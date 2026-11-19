# Pilot light: nothing runs while this is false. It is the single switch a failover flips
# (docs/ops/dr-failover.md). Today no resource reads it, because every compute resource is
# deferred (disaster-recovery.md). Adding one means gating it with `count = var.dr_active ? 1 : 0`
# and running scripts/dr-idle-audit.sh.
variable "dr_active" {
  description = "true only during a failover. false = pilot light, ~$0 idle."
  type        = bool
  default     = false
}
