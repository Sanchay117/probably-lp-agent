// Writes to Hedera testnet as the operator account in the environment. Scripts only: the site never
// holds a key, it reads the topic from the public mirror node.
import { AccountId, Client, Hbar, PrivateKey, TopicCreateTransaction, TopicId, TopicMessageSubmitTransaction } from "@hiero-ledger/sdk";

function parseKey(raw: string): PrivateKey {
  const k = raw.trim().replace(/^0x/, "");
  // The portal shows both forms: DER (starts 302...) and raw hex (64 characters, ECDSA).
  return k.startsWith("30") && k.length > 64 ? PrivateKey.fromStringDer(k) : PrivateKey.fromStringECDSA(k);
}

const MIRROR = "https://testnet.mirrornode.hedera.com";

// The account behind the key: HEDERA_ACCOUNT_ID if set, otherwise looked up on the mirror node from the
// key's EVM address (funding a new address from the faucet creates an account for it).
export async function operator(): Promise<{ client: Client; key: PrivateKey; accountId: string }> {
  const raw = process.env.HEDERA_PRIVATE_KEY;
  if (!raw) throw new Error("Set HEDERA_PRIVATE_KEY (a Hedera testnet ECDSA key).");
  const key = parseKey(raw);
  let accountId = process.env.HEDERA_ACCOUNT_ID;
  if (!accountId) {
    const evm = `0x${key.publicKey.toEvmAddress()}`;
    const res = await fetch(`${MIRROR}/api/v1/accounts/${evm}`, { headers: { accept: "application/json" } });
    if (!res.ok) throw new Error(`no testnet account for ${evm} yet: fund it from the faucet first`);
    accountId = ((await res.json()) as { account: string }).account;
  }
  // Fees are set in US cents, so at about 5 cents an HBAR a token association (5 cents each) or a 1M-gas
  // contract call costs more than the SDK's default 2 HBAR cap. (The SDK rejects caps over about 21 HBAR.)
  const client = Client.forTestnet().setOperator(AccountId.fromString(accountId), key).setDefaultMaxTransactionFee(new Hbar(20));
  return { client, key, accountId };
}

// A topic only this account can write to, with no admin key: nobody can delete it or change who writes.
export async function createTopic(memo: string): Promise<string> {
  const { client, key } = await operator();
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
  const { client } = await operator();
  try {
    const tx = await new TopicMessageSubmitTransaction().setTopicId(TopicId.fromString(topicId)).setMessage(message).execute(client);
    const receipt = await tx.getReceipt(client);
    return { seq: Number(receipt.topicSequenceNumber ?? 0), txId: tx.transactionId.toString() };
  } finally {
    client.close();
  }
}
