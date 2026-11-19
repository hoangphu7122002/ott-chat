# A free tripwire on the bill (hardening batch, item C).
#
# The architecture's promise is ~$0 a month (docs/architecture.md section 4), and
# nothing would say so if a loop, a leaked key or a new always-on resource broke
# it. A budget WITHOUT actions is free (this uses none). It only notifies; it
# stops nothing.
#
# The whole account, not just ott-: the account is shared (docs/ops/aws-account.md),
# and filtering by the `Project` tag would need that tag activated as a cost
# allocation tag in the billing console, which Terraform cannot do. $5 is far
# above this account's actual spend (about $1 a month) and far below a surprise.
#
# The e-mail goes through the alerts topic, not an address written here: the
# address is personal data and is deliberately not in git (alerts.tf). The
# topic's policy lets budgets.amazonaws.com publish to it.
resource "aws_budgets_budget" "monthly" {
  name         = "${module.config_general.resource_prefix}-monthly-cost-${local.environment}"
  budget_type  = "COST"
  time_unit    = "MONTHLY"
  limit_amount = "5"
  limit_unit   = "USD"

  # Spend has reached $4.
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 80
    threshold_type            = "PERCENTAGE"
    notification_type         = "ACTUAL"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }

  # AWS expects the month to end above $5.
  notification {
    comparison_operator       = "GREATER_THAN"
    threshold                 = 100
    threshold_type            = "PERCENTAGE"
    notification_type         = "FORECASTED"
    subscriber_sns_topic_arns = [aws_sns_topic.alerts.arn]
  }

  tags = local.common_tags

  depends_on = [aws_sns_topic_policy.alerts]
}
