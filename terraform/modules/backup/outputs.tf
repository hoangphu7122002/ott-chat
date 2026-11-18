output "bucket_name" {
  value = aws_s3_bucket.backup.bucket
}

output "bucket_arn" {
  value = aws_s3_bucket.backup.arn
}

output "policy_json" {
  description = "What the backup function may do beyond writing its own logs: write dumps, read its own dumps to copy a weekly, read its connection strings."
  value       = data.aws_iam_policy_document.writer.json
}

output "freshness_alarm_names" {
  value = [for a in aws_cloudwatch_metric_alarm.fresh : a.alarm_name]
}
