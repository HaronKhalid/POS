CREATE TABLE "categories" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"name" text NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"sync_seq" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "categories_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "categories_status_check" CHECK ("status" in ('active', 'archived'))
);
--> statement-breakpoint
CREATE TABLE "product_barcodes" (
	"organization_id" uuid,
	"product_id" uuid NOT NULL,
	"value" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "product_barcodes_pkey" PRIMARY KEY("organization_id","value")
);
--> statement-breakpoint
CREATE TABLE "products" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"category_id" uuid,
	"name" text NOT NULL,
	"sku" text,
	"unit" text NOT NULL,
	"selling_price" numeric(14,2) NOT NULL,
	"purchase_cost" numeric(14,2),
	"wholesale_price" numeric(14,2),
	"min_stock" numeric(12,3),
	"status" text DEFAULT 'active' NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"sync_seq" bigint NOT NULL,
	"created_by_user_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "products_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "products_status_check" CHECK ("status" in ('active', 'archived')),
	CONSTRAINT "products_unit_check" CHECK ("unit" in ('piece', 'pack', 'dozen', 'carton', 'kg', 'g', 'litre', 'ml', 'metre')),
	CONSTRAINT "products_selling_price_check" CHECK ("selling_price" >= 0),
	CONSTRAINT "products_purchase_cost_check" CHECK ("purchase_cost" >= 0),
	CONSTRAINT "products_wholesale_price_check" CHECK ("wholesale_price" >= 0),
	CONSTRAINT "products_min_stock_check" CHECK ("min_stock" >= 0)
);
--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "catalog_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
CREATE UNIQUE INDEX "categories_org_name_unique" ON "categories" ("organization_id",lower("name"));--> statement-breakpoint
CREATE INDEX "categories_org_seq_idx" ON "categories" ("organization_id","sync_seq");--> statement-breakpoint
CREATE INDEX "product_barcodes_product_idx" ON "product_barcodes" ("product_id");--> statement-breakpoint
CREATE UNIQUE INDEX "products_org_sku_unique" ON "products" ("organization_id",lower("sku")) WHERE "sku" is not null;--> statement-breakpoint
CREATE INDEX "products_org_seq_idx" ON "products" ("organization_id","sync_seq");--> statement-breakpoint
CREATE INDEX "products_org_status_name_idx" ON "products" ("organization_id","status","name");--> statement-breakpoint
ALTER TABLE "categories" ADD CONSTRAINT "categories_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");--> statement-breakpoint
ALTER TABLE "product_barcodes" ADD CONSTRAINT "product_barcodes_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "products"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_created_by_user_id_users_id_fkey" FOREIGN KEY ("created_by_user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "products" ADD CONSTRAINT "products_category_fk" FOREIGN KEY ("organization_id","category_id") REFERENCES "categories"("organization_id","id");