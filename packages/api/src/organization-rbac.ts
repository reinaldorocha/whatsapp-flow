// The implementation moved to @whatsapp-flow/db/organization-rbac so the
// auth package can seed RBAC at sign-up without a circular dependency
// (api -> auth -> db). This re-export keeps existing api imports working.
export * from "@whatsapp-flow/db/organization-rbac";
