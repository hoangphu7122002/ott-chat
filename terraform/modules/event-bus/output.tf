output "topic_arn" {
  description = "Publish here — chat's (T1's) only address."
  value       = aws_sns_topic.this.arn
}

output "queue_arns" {
  description = "One per consumer, keyed the same as var.consumers."
  value       = { for key, queue in aws_sqs_queue.queue : key => queue.arn }
}

output "queue_urls" {
  value = { for key, queue in aws_sqs_queue.queue : key => queue.id }
}

output "dlq_arns" {
  value = { for key, queue in aws_sqs_queue.dlq : key => queue.arn }
}

output "function_names" {
  value = { for key, fn in aws_lambda_function.this : key => fn.function_name }
}

output "function_arns" {
  value = { for key, fn in aws_lambda_function.this : key => fn.arn }
}

output "role_arns" {
  value = { for key, role in aws_iam_role.this : key => role.arn }
}
