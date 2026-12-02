import { generateVAPIDKeys } from "web-push";

/** Prints a new VAPID key pair for web push. Put the lines in .env.local / .env.production. Run once per deployment; changing the keys later drops every device's subscription. */
const keys = generateVAPIDKeys();
console.log(`VAPID_PUBLIC_KEY=${keys.publicKey}`);
console.log(`VAPID_PRIVATE_KEY=${keys.privateKey}`);
console.log("VAPID_SUBJECT=mailto:you@example.com");
