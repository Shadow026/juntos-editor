import { pgTable, serial, text, timestamp, integer, unique } from 'drizzle-orm/pg-core'

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  email: text('email').notNull().unique(),
  github_id: integer('github_id').unique(),
  name: text('name'),
  avatar_url: text('avatar_url'),
  created_at: timestamp('created_at').defaultNow().notNull(),
})

export const workspaces = pgTable('workspaces', {
  id: serial('id').primaryKey(),
  name: text('name').notNull(),
  slug: text('slug').notNull().unique(),
  owner_id: integer('owner_id').notNull().references(() => users.id),
  plan: text('plan').notNull().default('free'),
  granted_plan: text('granted_plan'),
  grant_expires_at: timestamp('grant_expires_at'),
  trial_ends_at: timestamp('trial_ends_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
})

export const workspace_members = pgTable(
  'workspace_members',
  {
    id: serial('id').primaryKey(),
    workspace_id: integer('workspace_id')
      .notNull()
      .references(() => workspaces.id),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull().default('member'), // owner | admin | member
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    uniqueMember: unique().on(table.workspace_id, table.user_id),
  })
)

export const documents = pgTable('documents', {
  id: serial('id').primaryKey(),
  workspace_id: integer('workspace_id')
    .notNull()
    .references(() => workspaces.id),
  title: text('title').notNull().default('Documento sin título'),
  type: text('type').notNull().default('doc'),
  created_by: integer('created_by')
    .notNull()
    .references(() => users.id),
  created_at: timestamp('created_at').defaultNow().notNull(),
  updated_at: timestamp('updated_at').defaultNow().notNull(),
  archived_at: timestamp('archived_at'),
})

export const document_members = pgTable(
  'document_members',
  {
    id: serial('id').primaryKey(),
    document_id: integer('document_id')
      .notNull()
      .references(() => documents.id),
    user_id: integer('user_id')
      .notNull()
      .references(() => users.id),
    role: text('role').notNull().default('editor'), // editor | commenter | viewer
    created_at: timestamp('created_at').defaultNow().notNull(),
  },
  (table) => ({
    uniqueDocMember: unique().on(table.document_id, table.user_id),
  })
)

export const share_links = pgTable('share_links', {
  id: serial('id').primaryKey(),
  document_id: integer('document_id')
    .notNull()
    .references(() => documents.id),
  token_hash: text('token_hash').notNull().unique(),
  role: text('role').notNull().default('viewer'), // editor | commenter | viewer
  expires_at: timestamp('expires_at'),
  created_by: integer('created_by')
    .notNull()
    .references(() => users.id),
  revoked_at: timestamp('revoked_at'),
  created_at: timestamp('created_at').defaultNow().notNull(),
})

export const document_state = pgTable('document_state', {
  document_id: integer('document_id')
    .primaryKey()
    .references(() => documents.id),
  state: text('state').notNull(), // Yjs update codificado en base64
  updated_at: timestamp('updated_at').defaultNow().notNull(),
})

export const plans = pgTable('plans', {
  id: serial('id').primaryKey(),
  name: text('name').notNull().unique(), // free | pro
  limits: text('limits').notNull(), // JSON string con límites del plan
  created_at: timestamp('created_at').defaultNow().notNull(),
})

export type User = typeof users.$inferSelect
export type Workspace = typeof workspaces.$inferSelect
export type WorkspaceMember = typeof workspace_members.$inferSelect
export type Document = typeof documents.$inferSelect
export type DocumentMember = typeof document_members.$inferSelect
export type ShareLink = typeof share_links.$inferSelect
export type Plan = typeof plans.$inferSelect
