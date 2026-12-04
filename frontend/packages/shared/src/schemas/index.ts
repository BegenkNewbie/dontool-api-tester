import { z } from 'zod';

export const HTTP_METHODS = [
  'GET',
  'HEAD',
  'POST',
  'PUT',
  'PATCH',
  'DELETE',
  'OPTIONS',
] as const;

export const HttpMethodSchema = z.enum(HTTP_METHODS);
export type HttpMethod = z.infer<typeof HttpMethodSchema>;

export const KeyValueRowSchema = z.object({
  id: z.string().min(1),
  key: z.string(),
  value: z.string(),
  enabled: z.boolean().default(true),
  description: z.string().optional(),
});
export type KeyValueRow = z.infer<typeof KeyValueRowSchema>;

export const MultipartFieldSchema = z.object({
  id: z.string().min(1),
  key: z.string(),
  kind: z.enum(['text', 'file']),
  value: z.string(),
  fileName: z.string().optional(),
  enabled: z.boolean().default(true),
});
export type MultipartField = z.infer<typeof MultipartFieldSchema>;

export const AuthConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('basic'),
    username: z.string(),
    password: z.string(),
  }),
  z.object({
    type: z.literal('bearer'),
    token: z.string(),
  }),
  z.object({
    type: z.literal('apiKey'),
    key: z.string(),
    value: z.string(),
    in: z.enum(['header', 'query']),
  }),
]);
export type AuthConfig = z.infer<typeof AuthConfigSchema>;

export const BodyConfigSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('none') }),
  z.object({
    type: z.literal('json'),
    raw: z.string(),
  }),
  z.object({
    type: z.literal('text'),
    raw: z.string(),
    contentType: z.string().default('text/plain'),
  }),
  z.object({
    type: z.literal('urlencoded'),
    rows: z.array(KeyValueRowSchema),
  }),
  z.object({
    type: z.literal('multipart'),
    fields: z.array(MultipartFieldSchema),
  }),
]);
export type BodyConfig = z.infer<typeof BodyConfigSchema>;

export const ResponseExtractRuleSchema = z.object({
  id: z.string().min(1),
  jsonPath: z.string(),
  targetVar: z.string(),
  enabled: z.boolean().default(true),
});
export type ResponseExtractRule = z.infer<typeof ResponseExtractRuleSchema>;

export const RequestTemplateSchema = z.object({
  schemaVersion: z.literal(1),
  url: z.string(),
  params: z.array(KeyValueRowSchema),
  headers: z.array(KeyValueRowSchema),
  auth: AuthConfigSchema,
  body: BodyConfigSchema,
  timeoutMs: z.number().int().min(100).max(60_000).default(30_000),
  extractors: z.array(ResponseExtractRuleSchema).optional(),
});
export type RequestTemplate = z.infer<typeof RequestTemplateSchema>;

export const EnvironmentVariableSchema = z.object({
  id: z.string().min(1),
  key: z.string().min(1),
  value: z.string(),
  enabled: z.boolean().default(true),
  isSecret: z.boolean().optional(),
});
export type EnvironmentVariable = z.infer<typeof EnvironmentVariableSchema>;

export const EnvironmentSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1).default('ws-local-personal'),
  name: z.string().min(1).max(120),
  variables: z.array(EnvironmentVariableSchema),
  version: z.number().int().default(1).optional(),
});
export type Environment = z.infer<typeof EnvironmentSchema>;

export const WorkspaceSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1).max(120),
  kind: z.enum(['personal', 'shared']).default('personal'),
  createdAt: z.string(),
});
export type Workspace = z.infer<typeof WorkspaceSchema>;

export const SavedRequestSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1).default('ws-local-personal'),
  collectionId: z.string().min(1),
  folderId: z.string().nullable(),
  name: z.string().min(1).max(120),
  method: HttpMethodSchema,
  template: RequestTemplateSchema,
  sortKey: z.number().int().default(0),
  version: z.number().int().default(1),
  updatedAt: z.string(),
});
export type SavedRequest = z.infer<typeof SavedRequestSchema>;

export const FolderSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1).default('ws-local-personal'),
  collectionId: z.string().min(1),
  parentId: z.string().nullable(),
  name: z.string().min(1).max(120),
  sortKey: z.number().int().default(0),
  version: z.number().int().default(1),
});
export type Folder = z.infer<typeof FolderSchema>;

export const CollectionSchema = z.object({
  id: z.string().min(1),
  workspaceId: z.string().min(1).default('ws-local-personal'),
  name: z.string().min(1).max(120),
  sortKey: z.number().int().default(0),
  version: z.number().int().default(1),
});
export type Collection = z.infer<typeof CollectionSchema>;

export const NativeExportV1Schema = z.object({
  format: z.literal('api-space-native'),
  schemaVersion: z.literal(1),
  exportedAt: z.string(),
  collections: z.array(CollectionSchema),
  folders: z.array(FolderSchema),
  requests: z.array(SavedRequestSchema),
  environments: z.array(EnvironmentSchema),
});
export type NativeExportV1 = z.infer<typeof NativeExportV1Schema>;
