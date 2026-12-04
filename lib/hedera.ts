// Writes to Hedera testnet as the operator account in the environment. Scripts only: the site never
// holds a key, it reads the topic from the public mirror node.
import { AccountId, Client, PrivateKey, TopicCreateTransaction, TopicId, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";

function parseKey(raw: string): PrivateKey {
  const k = raw.trim().replace(/^0x/, "");
  // The portal shows both forms: DER (starts 302...) and raw hex (64 characters, ECDSA).
  return k.startsWith("30") && k.length > 64 ? PrivateKey.fromStringDer(k) : PrivateKey.fromStringECDSA(k);
}

export function operator(): { client: Client; key: PrivateKey; accountId: string } {
  const accountId = process.env.HEDERA_ACCOUNT_ID;
  const raw = process.env.HEDERA_PRIVATE_KEY;
  if (!accountId || !raw) throw new Error("Set HEDERA_ACCOUNT_ID and HEDERA_PRIVATE_KEY (a Hedera testnet account).");
  const key = parseKey(raw);
  const client = Client.forTestnet().setOperator(AccountId.fromString(accountId), key);
  return { client, key, accountId };
}

// A topic only this account can write to, with no admin key: nobody can delete it or change who writes.
export async function createTopic(memo: string): Promise<string> {
  const { client, key } = operator();
  try {
    const tx = await new TopicCreateTransaction().setTopicMemo(memo).setSubmitKey(key.publicKey).execute(client);
    const receipt = await tx.getReceipt(client);
    if (!receipt.topicId) throw new Error("no topic id in the receipt");
    return receipt.topicId.toString();
  } finally {
    client.close();
  }
}

export async function submitMessage(topicId: string, message: string): Promise<{ seq: number; txId: string }> {
  const { client } = operator();
  try {
    const tx = await new TopicMessageSubmitTransaction().setTopicId(TopicId.fromString(topicId)).setMessage(message).execute(client);
    const receipt = await tx.getReceipt(client);
    return { seq: Number(receipt.topicSequenceNumber ?? 0), txId: tx.transactionId.toString() };
  } finally {
    client.close();
  }
}
