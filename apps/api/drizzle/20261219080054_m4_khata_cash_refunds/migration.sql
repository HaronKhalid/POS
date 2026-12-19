CREATE TABLE "cash_entries" (
	"organization_id" uuid,
	"id" uuid,
	"branch_id" uuid NOT NULL,
	"device_id" uuid,
	"actor_membership_id" uuid NOT NULL,
	"direction" text NOT NULL,
	"type" text NOT NULL,
	"category" text,
	"supplier_name" text,
	"amount" numeric(14,2) NOT NULL,
	"source" text NOT NULL,
	"note" text,
	"occurred_at" timestamp with time zone NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "cash_entries_pkey" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "cash_entries_type_check" CHECK (("direction" = 'out' and "type" in ('expense', 'supplier_payment', 'owner_drawing', 'other_out'))
        or ("direction" = 'in' and "type" in ('owner_added', 'other_in'))),
	CONSTRAINT "cash_entries_category_check" CHECK ("category" is null or ("type" = 'expense' and "category" in ('electricity', 'rent', 'salary', 'tea_food', 'transport', 'repairs', 'other'))),
	CONSTRAINT "cash_entries_source_check" CHECK ("source" in ('drawer', 'bank')),
	CONSTRAINT "cash_entries_amount_check" CHECK ("amount" > 0)
);
--> statement-breakpoint
CREATE TABLE "customer_ledger" (
	"organization_id" uuid,
	"id" uuid,
	"customer_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"device_id" uuid,
	"actor_membership_id" uuid NOT NULL,
	"type" text NOT NULL,
	"amount" numeric(14,2) NOT NULL,
	"delta" numeric(14,2) NOT NULL,
	"method" text,
	"note" text,
	"sale_id" uuid,
	"refund_id" uuid,
	"occurred_at" timestamp with time zone NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_ledger_pkey" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "customer_ledger_type_check" CHECK ("type" in ('sale_credit', 'manual_credit', 'payment', 'adjustment', 'sale_return')),
	CONSTRAINT "customer_ledger_method_check" CHECK ("method" is null or "method" in ('cash', 'bank', 'wallet')),
	CONSTRAINT "customer_ledger_amount_check" CHECK (("type" in ('sale_credit', 'manual_credit') and "amount" > 0 and "delta" = "amount")
        or ("type" in ('payment', 'sale_return') and "amount" > 0 and "delta" = -"amount")
        or ("type" = 'adjustment' and "amount" <> 0 and "delta" = "amount")),
	CONSTRAINT "customer_ledger_payment_method_check" CHECK ("type" <> 'payment' or "method" is not null)
);
--> statement-breakpoint
CREATE TABLE "customers" (
	"organization_id" uuid,
	"id" uuid,
	"name" text NOT NULL,
	"phone" text,
	"address" text,
	"credit_limit" numeric(14,2),
	"balance" numeric(14,2) DEFAULT '0' NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"sync_seq" bigint NOT NULL,
	"last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by_membership_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customers_pkey" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "customers_status_check" CHECK ("status" in ('active', 'archived')),
	CONSTRAINT "customers_credit_limit_check" CHECK ("credit_limit" >= 0)
);
--> statement-breakpoint
CREATE TABLE "day_closes" (
	"organization_id" uuid,
	"id" uuid,
	"branch_id" uuid NOT NULL,
	"business_date" date NOT NULL,
	"closed_by_membership_id" uuid NOT NULL,
	"device_id" uuid,
	"expected" numeric(14,2) NOT NULL,
	"counted" numeric(14,2) NOT NULL,
	"difference" numeric(14,2) NOT NULL,
	"left_in_drawer" numeric(14,2) NOT NULL,
	"denominations" jsonb DEFAULT '{}' NOT NULL,
	"reason" text,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"payload_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "day_closes_pkey" PRIMARY KEY("organization_id","id"),
	CONSTRAINT "day_closes_branch_date_unique" UNIQUE("organization_id","branch_id","business_date"),
	CONSTRAINT "day_closes_amounts_check" CHECK ("counted" >= 0 and "left_in_drawer" >= 0 and "left_in_drawer" <= "counted"
        and "difference" = "counted" - "expected")
);
--> statement-breakpoint
CREATE TABLE "sale_refund_items" (
	"organization_id" uuid NOT NULL,
	"refund_id" uuid,
	"sale_id" uuid NOT NULL,
	"line_no" integer,
	"product_id" uuid NOT NULL,
	"quantity" numeric(14,3) NOT NULL,
	"amount" numeric(14,2) NOT NULL,
	"unit_cost" numeric(14,4),
	CONSTRAINT "sale_refund_items_pkey" PRIMARY KEY("refund_id","line_no"),
	CONSTRAINT "sale_refund_items_amounts_check" CHECK ("quantity" > 0 and "amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sale_refunds" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"client_operation_id" uuid NOT NULL,
	"payload_hash" text NOT NULL,
	"kind" text NOT NULL,
	"reason" text NOT NULL,
	"amount" numeric(14,2) NOT NULL,
	"cash_amount" numeric(14,2) NOT NULL,
	"udhaar_amount" numeric(14,2) NOT NULL,
	"actor_membership_id" uuid NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sale_refunds_client_op_unique" UNIQUE("organization_id","client_operation_id"),
	CONSTRAINT "sale_refunds_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sale_refunds_kind_check" CHECK ("kind" in ('refund', 'void')),
	CONSTRAINT "sale_refunds_amounts_check" CHECK ("amount" >= 0 and "cash_amount" >= 0 and "udhaar_amount" >= 0
        and "amount" = "cash_amount" + "udhaar_amount")
);
--> statement-breakpoint
ALTER TABLE "memberships" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "customers_seq" bigint DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "address" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "phone" text;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "receipt_footer" text DEFAULT 'Thank you! Please visit again.' NOT NULL;--> statement-breakpoint
ALTER TABLE "organizations" ADD COLUMN "cashier_discount_limit_pct" numeric(5,2) DEFAULT '5' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "refunded_quantity" numeric(14,3) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_items" ADD COLUMN "refunded_amount" numeric(14,2) DEFAULT '0' NOT NULL;--> statement-breakpoint
ALTER TABLE "sale_payments" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "customer_id" uuid;--> statement-breakpoint
ALTER TABLE "sales" ADD COLUMN "refunded_total" numeric(14,2) DEFAULT '0' NOT NULL;--> statement-breakpoint
CREATE INDEX "cash_entries_branch_idx" ON "cash_entries" ("organization_id","branch_id","occurred_at");--> statement-breakpoint
CREATE INDEX "customer_ledger_customer_idx" ON "customer_ledger" ("organization_id","customer_id","occurred_at");--> statement-breakpoint
CREATE INDEX "customer_ledger_branch_idx" ON "customer_ledger" ("organization_id","branch_id","occurred_at");--> statement-breakpoint
CREATE INDEX "customers_org_seq_idx" ON "customers" ("organization_id","sync_seq");--> statement-breakpoint
CREATE INDEX "customers_org_balance_idx" ON "customers" ("organization_id","balance");--> statement-breakpoint
CREATE INDEX "customers_org_activity_idx" ON "customers" ("organization_id","last_activity_at");--> statement-breakpoint
CREATE UNIQUE INDEX "memberships_org_phone_active_unique" ON "memberships" ("organization_id","phone") WHERE "phone" is not null and "status" = 'active';--> statement-breakpoint
CREATE INDEX "sale_refund_items_sale_idx" ON "sale_refund_items" ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_refunds_sale_idx" ON "sale_refunds" ("sale_id");--> statement-breakpoint
CREATE INDEX "sale_refunds_branch_created_idx" ON "sale_refunds" ("organization_id","branch_id","created_at");--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id");--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "cash_entries" ADD CONSTRAINT "cash_entries_actor_fk" FOREIGN KEY ("organization_id","actor_membership_id") REFERENCES "memberships"("organization_id","id");--> statement-breakpoint
ALTER TABLE "customer_ledger" ADD CONSTRAINT "customer_ledger_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id");--> statement-breakpoint
ALTER TABLE "customer_ledger" ADD CONSTRAINT "customer_ledger_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "customers"("organization_id","id");--> statement-breakpoint
ALTER TABLE "customer_ledger" ADD CONSTRAINT "customer_ledger_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "customer_ledger" ADD CONSTRAINT "customer_ledger_sale_fk" FOREIGN KEY ("organization_id","sale_id") REFERENCES "sales"("organization_id","id");--> statement-breakpoint
ALTER TABLE "customer_ledger" ADD CONSTRAINT "customer_ledger_refund_fk" FOREIGN KEY ("organization_id","refund_id") REFERENCES "sale_refunds"("organization_id","id");--> statement-breakpoint
ALTER TABLE "customer_ledger" ADD CONSTRAINT "customer_ledger_actor_fk" FOREIGN KEY ("organization_id","actor_membership_id") REFERENCES "memberships"("organization_id","id");--> statement-breakpoint
ALTER TABLE "customers" ADD CONSTRAINT "customers_organization_id_organizations_id_fkey" FOREIGN KEY ("organization_id") REFERENCES "organizations"("id");--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id");--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "day_closes" ADD CONSTRAINT "day_closes_actor_fk" FOREIGN KEY ("organization_id","closed_by_membership_id") REFERENCES "memberships"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "customers"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sale_refund_items" ADD CONSTRAINT "sale_refund_items_refund_fk" FOREIGN KEY ("organization_id","refund_id") REFERENCES "sale_refunds"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sale_refunds" ADD CONSTRAINT "sale_refunds_actor_user_id_users_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "sale_refunds" ADD CONSTRAINT "sale_refunds_sale_fk" FOREIGN KEY ("organization_id","sale_id") REFERENCES "sales"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sale_refunds" ADD CONSTRAINT "sale_refunds_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sale_refunds" ADD CONSTRAINT "sale_refunds_actor_fk" FOREIGN KEY ("organization_id","actor_membership_id") REFERENCES "memberships"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_customer_fk" FOREIGN KEY ("organization_id","customer_id") REFERENCES "customers"("organization_id","id");--> statement-breakpoint
ALTER TABLE "organizations" ADD CONSTRAINT "organizations_discount_limit_check" CHECK ("cashier_discount_limit_pct" between 0 and 100);--> statement-breakpoint
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_refunded_check" CHECK ("refunded_quantity" >= 0 and "refunded_quantity" <= "quantity"
        and "refunded_amount" >= 0 and "refunded_amount" <= "line_total");--> statement-breakpoint
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_customer_check" CHECK (("method" = 'udhaar' and "customer_id" is not null and "tendered" = "amount")
        or ("method" <> 'udhaar' and "customer_id" is null));--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_refunded_total_check" CHECK ("refunded_total" >= 0 and "refunded_total" <= "grand_total");--> statement-breakpoint
ALTER TABLE "sale_payments" DROP CONSTRAINT "sale_payments_method_check", ADD CONSTRAINT "sale_payments_method_check" CHECK ("method" in ('cash', 'udhaar'));--> statement-breakpoint
ALTER TABLE "sales" DROP CONSTRAINT "sales_status_check", ADD CONSTRAINT "sales_status_check" CHECK ("status" in ('completed', 'partially_refunded', 'refunded', 'voided'));--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_type_check", ADD CONSTRAINT "stock_movements_type_check" CHECK ("type" in ('opening', 'purchase', 'sale', 'adjustment', 'damage', 'expiry', 'loss', 'return'));--> statement-breakpoint
ALTER TABLE "stock_movements" DROP CONSTRAINT "stock_movements_sign_check", ADD CONSTRAINT "stock_movements_sign_check" CHECK (("type" in ('opening', 'purchase', 'return') and "quantity_delta" > 0)
        or ("type" in ('sale', 'damage', 'expiry', 'loss') and "quantity_delta" < 0)
        or "type" = 'adjustment');--> statement-breakpoint
-- Backfill (M4 §2): copy existing users' phones to their memberships in E.164 for phone + PIN sign-in.
-- Pakistani forms only (03…, 3…, 92…, +92…); one active member per phone and shop, first come first.
WITH normalised AS (
	SELECT m.id, m.organization_id, m.status,
		CASE
			WHEN d ~ '^03[0-9]{9}$' THEN '+92' || substr(d, 2)
			WHEN d ~ '^3[0-9]{9}$' THEN '+92' || d
			WHEN d ~ '^923[0-9]{9}$' THEN '+' || d
			WHEN d ~ '^00923[0-9]{9}$' THEN '+' || substr(d, 3)
		END AS phone
	FROM "memberships" m
	JOIN "users" u ON u.id = m.user_id
	CROSS JOIN LATERAL (SELECT regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') AS d) x
), ranked AS (
	SELECT id, phone, row_number() OVER (PARTITION BY organization_id, phone ORDER BY (status = 'active') DESC, id) AS rn
	FROM normalised WHERE phone IS NOT NULL
)
UPDATE "memberships" m SET "phone" = r.phone FROM ranked r WHERE r.id = m.id AND r.rn = 1;
