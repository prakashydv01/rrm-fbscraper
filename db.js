import "dotenv/config";
import { MongoClient } from "mongodb";

let col;

export async function getCol() {
  if (col) return col;
  const client = new MongoClient(process.env.MONGO_URI);
  await client.connect();
  col = client.db(process.env.DB_NAME).collection("posts");
  await col.createIndex({ url: 1 }, { unique: true });
  return col;
}