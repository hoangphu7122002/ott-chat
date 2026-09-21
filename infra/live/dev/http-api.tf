# One HTTP API for the whole system (D-99). Each service file below adds its
# own route to it — this file only stands the API itself up.
module "http_api" {
  source = "../../modules/http-api"

  name = "ott-chat-dev"
}
