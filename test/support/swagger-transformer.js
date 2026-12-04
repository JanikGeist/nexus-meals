// ts-jest AST transformer running the Nest Swagger plugin as `nest build` does
// (nest-cli.json), so the OpenAPI document the specs read has the response
// shapes the plugin derives from the *.dto.ts classes.
const swagger = require("@nestjs/swagger/plugin");

module.exports.name = "nestjs-swagger-transformer";
module.exports.version = 1;
module.exports.factory = (compiler) =>
  swagger.before({ introspectComments: true }, compiler.program);
