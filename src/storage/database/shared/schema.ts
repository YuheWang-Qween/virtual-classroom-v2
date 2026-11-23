import { pgTable, serial, timestamp, integer, jsonb, text, varchar, index } from "drizzle-orm/pg-core"
import { sql } from "drizzle-orm"


export const healthCheck = pgTable("health_check", {
	id: serial().notNull(),
	updatedAt: timestamp("updated_at", { withTimezone: true, mode: 'string'}).defaultNow(),
});

/**
 * 模拟授课练习记录：学生（师范生）每次"下课"生成一条。
 * user_id 存 Supabase auth.users.id，但不建外键约束——
 * auth schema 由 Supabase 托管，迁移工具不允许修改内置 schema；
 * 数据访问全部经由服务端 service_role client + 角色校验完成。
 */
export const practiceSessions = pgTable("practice_sessions", {
	id: varchar("id", { length: 36 }).primaryKey().default(sql`gen_random_uuid()`),
	user_id: varchar("user_id", { length: 36 }).notNull(),
	display_name: varchar("display_name", { length: 128 }).notNull(),
	student_number: varchar("student_number", { length: 64 }),
	org_name: varchar("org_name", { length: 128 }),
	subject_id: varchar("subject_id", { length: 64 }).notNull(),
	subject_name: varchar("subject_name", { length: 64 }).notNull(),
	textbook_excerpt: varchar("textbook_excerpt", { length: 300 }),
	started_at: timestamp("started_at", { withTimezone: true }).notNull(),
	ended_at: timestamp("ended_at", { withTimezone: true }).notNull(),
	duration_seconds: integer("duration_seconds").notNull(),
	message_count: integer("message_count").notNull(),
	student_message_count: integer("student_message_count").notNull(),
	participating_students: integer("participating_students").notNull(),
	report_html: text("report_html"),
	analysis: jsonb("analysis"),
	created_at: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
}, (table) => [
	index("practice_sessions_user_id_idx").on(table.user_id),
	index("practice_sessions_created_at_idx").on(table.created_at),
]);
