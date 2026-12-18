CREATE TABLE "inventory_balances" (
	"organization_id" uuid NOT NULL,
	"branch_id" uuid,
	"product_id" uuid,
	"quantity" numeric(14,3) DEFAULT '0' NOT NULL,
	"avg_cost" numeric(14,4),
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "inventory_balances_pkey" PRIMARY KEY("branch_id","product_id"),
	CONSTRAINT "inventory_balances_avg_cost_check" CHECK ("avg_cost" >= 0)
);
--> statement-breakpoint
CREATE TABLE "sale_items" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"line_no" integer NOT NULL,
	"product_id" uuid NOT NULL,
	"product_name" text NOT NULL,
	"sku" text,
	"barcode" text,
	"unit" text NOT NULL,
	"quantity" numeric(14,3) NOT NULL,
	"unit_price" numeric(14,2) NOT NULL,
	"catalog_price" numeric(14,2) NOT NULL,
	"unit_cost" numeric(14,4),
	"amount_entered" numeric(14,2),
	"subtotal" numeric(14,2) NOT NULL,
	"discount_amount" numeric(14,2) NOT NULL,
	"tax_amount" numeric(14,2) NOT NULL,
	"line_total" numeric(14,2) NOT NULL,
	CONSTRAINT "sale_items_line_unique" UNIQUE("sale_id","line_no"),
	CONSTRAINT "sale_items_amounts_check" CHECK ("quantity" > 0 and "unit_price" >= 0 and "discount_amount" >= 0
        and "discount_amount" <= "subtotal"
        and "line_total" = "subtotal" - "discount_amount" + "tax_amount")
);
--> statement-breakpoint
CREATE TABLE "sale_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"sale_id" uuid NOT NULL,
	"method" text NOT NULL,
	"amount" numeric(14,2) NOT NULL,
	"tendered" numeric(14,2) NOT NULL,
	CONSTRAINT "sale_payments_method_check" CHECK ("method" in ('cash')),
	CONSTRAINT "sale_payments_amount_check" CHECK ("amount" > 0 and "tendered" >= "amount")
);
--> statement-breakpoint
CREATE TABLE "sales" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"device_id" uuid NOT NULL,
	"client_transaction_id" uuid NOT NULL,
	"payload_hash" text NOT NULL,
	"receipt_number" text NOT NULL,
	"cashier_membership_id" uuid NOT NULL,
	"cashier_user_id" uuid NOT NULL,
	"status" text DEFAULT 'completed' NOT NULL,
	"currency_code" text NOT NULL,
	"subtotal" numeric(14,2) NOT NULL,
	"discount_total" numeric(14,2) NOT NULL,
	"tax_total" numeric(14,2) NOT NULL,
	"grand_total" numeric(14,2) NOT NULL,
	"paid_total" numeric(14,2) NOT NULL,
	"change_due" numeric(14,2) NOT NULL,
	"flags" text[] DEFAULT '{}'::text[] NOT NULL,
	"sold_at" timestamp with time zone NOT NULL,
	"received_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "sales_client_txn_unique" UNIQUE("organization_id","client_transaction_id"),
	CONSTRAINT "sales_receipt_unique" UNIQUE("organization_id","receipt_number"),
	CONSTRAINT "sales_org_id_unique" UNIQUE("organization_id","id"),
	CONSTRAINT "sales_status_check" CHECK ("status" in ('completed', 'voided')),
	CONSTRAINT "sales_amounts_check" CHECK ("subtotal" >= 0 and "discount_total" >= 0 and "tax_total" >= 0
        and "grand_total" >= 0 and "paid_total" >= 0 and "change_due" >= 0
        and "grand_total" = "subtotal" - "discount_total" + "tax_total"
        and "paid_total" = "grand_total")
);
--> statement-breakpoint
CREATE TABLE "stock_adjustments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"client_operation_id" uuid NOT NULL,
	"payload_hash" text NOT NULL,
	"actor_user_id" uuid NOT NULL,
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_adjustments_client_op_unique" UNIQUE("organization_id","client_operation_id")
);
--> statement-breakpoint
CREATE TABLE "stock_movements" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7(),
	"organization_id" uuid NOT NULL,
	"branch_id" uuid NOT NULL,
	"product_id" uuid NOT NULL,
	"type" text NOT NULL,
	"quantity_delta" numeric(14,3) NOT NULL,
	"unit_cost" numeric(14,4),
	"quantity_after" numeric(14,3) NOT NULL,
	"source_type" text NOT NULL,
	"source_id" uuid NOT NULL,
	"reason" text,
	"actor_user_id" uuid,
	"device_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "stock_movements_type_check" CHECK ("type" in ('opening', 'purchase', 'sale', 'adjustment', 'damage', 'expiry', 'loss')),
	CONSTRAINT "stock_movements_nonzero_check" CHECK ("quantity_delta" <> 0),
	CONSTRAINT "stock_movements_sign_check" CHECK (("type" in ('opening', 'purchase') and "quantity_delta" > 0)
        or ("type" in ('sale', 'damage', 'expiry', 'loss') and "quantity_delta" < 0)
        or "type" = 'adjustment')
);
--> statement-breakpoint
CREATE INDEX "inventory_balances_org_branch_idx" ON "inventory_balances" ("organization_id","branch_id");--> statement-breakpoint
CREATE INDEX "sale_items_product_idx" ON "sale_items" ("organization_id","product_id");--> statement-breakpoint
CREATE INDEX "sale_payments_sale_idx" ON "sale_payments" ("sale_id");--> statement-breakpoint
CREATE INDEX "sales_org_branch_sold_idx" ON "sales" ("organization_id","branch_id","sold_at");--> statement-breakpoint
CREATE INDEX "sales_org_cashier_sold_idx" ON "sales" ("organization_id","cashier_user_id","sold_at");--> statement-breakpoint
CREATE INDEX "stock_movements_branch_product_idx" ON "stock_movements" ("branch_id","product_id","id");--> statement-breakpoint
CREATE INDEX "stock_movements_source_idx" ON "stock_movements" ("source_type","source_id");--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "inventory_balances" ADD CONSTRAINT "inventory_balances_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "products"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_sale_fk" FOREIGN KEY ("organization_id","sale_id") REFERENCES "sales"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "products"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sale_payments" ADD CONSTRAINT "sale_payments_sale_fk" FOREIGN KEY ("organization_id","sale_id") REFERENCES "sales"("organization_id","id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_device_id_devices_id_fkey" FOREIGN KEY ("device_id") REFERENCES "devices"("id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_cashier_user_id_users_id_fkey" FOREIGN KEY ("cashier_user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "sales" ADD CONSTRAINT "sales_cashier_membership_fk" FOREIGN KEY ("organization_id","cashier_membership_id") REFERENCES "memberships"("organization_id","id");--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_actor_user_id_users_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_actor_user_id_users_id_fkey" FOREIGN KEY ("actor_user_id") REFERENCES "users"("id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_branch_fk" FOREIGN KEY ("organization_id","branch_id") REFERENCES "branches"("organization_id","id");--> statement-breakpoint
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_product_fk" FOREIGN KEY ("organization_id","product_id") REFERENCES "products"("organization_id","id");