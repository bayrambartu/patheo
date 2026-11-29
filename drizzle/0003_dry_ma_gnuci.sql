DROP INDEX "cv_version_app_idx";--> statement-breakpoint
ALTER TABLE "cv_version" ADD COLUMN "header" jsonb NOT NULL;--> statement-breakpoint
ALTER TABLE "cv_version" ADD COLUMN "inputs_hash" text NOT NULL;--> statement-breakpoint
ALTER TABLE "cv_version" ADD COLUMN "approved_at" timestamp;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "location" text;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "linkedin_url" text;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "website_url" text;--> statement-breakpoint
ALTER TABLE "profile" ADD COLUMN "github_url" text;--> statement-breakpoint
CREATE UNIQUE INDEX "cv_version_app_locale_idx" ON "cv_version" USING btree ("application_id","locale");