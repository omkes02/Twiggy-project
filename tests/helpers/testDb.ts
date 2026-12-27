import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import * as schema from "@/lib/db/schema";
import { seedCatalogue } from "@/lib/db/seedData";

const CREATE_SCHEMA_SQL = `
CREATE TYPE diet AS ENUM ('jain', 'veg', 'eggetarian', 'nonveg');
CREATE TYPE veg_type AS ENUM ('veg', 'egg', 'nonveg');
CREATE TYPE token_scope AS ENUM ('web', 'mcp', 'eval');
CREATE TYPE order_status AS ENUM ('PLACED', 'ACCEPTED', 'PREPARING', 'OUT_FOR_DELIVERY', 'DELIVERED', 'CANCELLED');

CREATE TABLE users (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email text UNIQUE,
  password_hash text,
  name text NOT NULL,
  city text NOT NULL,
  address_label text NOT NULL,
  address_lat double precision NOT NULL,
  address_lng double precision NOT NULL,
  diet diet NOT NULL DEFAULT 'veg',
  allergens text[] NOT NULL DEFAULT '{}',
  default_budget integer NOT NULL DEFAULT 500,
  is_eval boolean NOT NULL DEFAULT false,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE auth_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash text NOT NULL UNIQUE,
  scope token_scope NOT NULL,
  label text NOT NULL DEFAULT 'Session',
  expires_at timestamptz NOT NULL,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE restaurants (
  id text PRIMARY KEY,
  name text NOT NULL,
  city text NOT NULL,
  cuisine text NOT NULL,
  description text NOT NULL,
  lat double precision NOT NULL,
  lng double precision NOT NULL,
  rating double precision NOT NULL,
  open_hours text NOT NULL,
  is_open boolean NOT NULL DEFAULT true,
  price_band integer NOT NULL
);

CREATE TABLE dishes (
  id text PRIMARY KEY,
  restaurant_id text NOT NULL REFERENCES restaurants(id) ON DELETE CASCADE,
  name text NOT NULL,
  veg_type veg_type NOT NULL,
  jain_friendly boolean NOT NULL DEFAULT false,
  spice_level integer NOT NULL,
  allergens text[],
  price integer NOT NULL,
  prep_minutes integer NOT NULL,
  rating double precision NOT NULL,
  is_available boolean NOT NULL DEFAULT true
);

CREATE TABLE carts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text REFERENCES restaurants(id) ON DELETE SET NULL,
  version integer NOT NULL DEFAULT 1,
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE cart_items (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  dish_id text NOT NULL REFERENCES dishes(id) ON DELETE CASCADE,
  quantity integer NOT NULL,
  unit_price_snapshot integer NOT NULL
);
CREATE UNIQUE INDEX cart_items_cart_dish_uidx ON cart_items(cart_id, dish_id);

CREATE TABLE order_confirmations (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  cart_id uuid NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
  cart_version integer NOT NULL,
  cart_hash text NOT NULL,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  items_snapshot jsonb NOT NULL,
  address_snapshot jsonb NOT NULL,
  subtotal integer NOT NULL,
  delivery_fee integer NOT NULL,
  packaging_fee integer NOT NULL,
  tax integer NOT NULL,
  total integer NOT NULL,
  eta_minutes integer NOT NULL,
  requires_high_value_confirm boolean NOT NULL DEFAULT false,
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE orders (
  id text PRIMARY KEY,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  restaurant_id text NOT NULL REFERENCES restaurants(id),
  confirmation_id text NOT NULL UNIQUE REFERENCES order_confirmations(id),
  idempotency_key text NOT NULL,
  items_snapshot jsonb NOT NULL,
  address_snapshot jsonb NOT NULL,
  subtotal integer NOT NULL,
  delivery_fee integer NOT NULL,
  packaging_fee integer NOT NULL,
  tax integer NOT NULL,
  total integer NOT NULL,
  eta_minutes integer NOT NULL,
  status order_status NOT NULL DEFAULT 'PLACED',
  cancel_reason text,
  placed_at timestamptz NOT NULL DEFAULT now(),
  cancelled_at timestamptz
);
CREATE UNIQUE INDEX orders_user_idem_uidx ON orders(user_id, idempotency_key);

CREATE TABLE order_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  order_id text NOT NULL REFERENCES orders(id) ON DELETE CASCADE,
  status order_status NOT NULL,
  note text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE llm_usage (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid REFERENCES users(id) ON DELETE SET NULL,
  day date NOT NULL,
  input_tokens integer NOT NULL DEFAULT 0,
  output_tokens integer NOT NULL DEFAULT 0,
  estimated_cost_usd numeric(10, 6) NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);
`;

export async function createSeededTestDb() {
  const client = new PGlite();
  await client.exec(CREATE_SCHEMA_SQL);
  const db = drizzle(client, { schema });
  await seedCatalogue(db);
  return { client, db };
}
