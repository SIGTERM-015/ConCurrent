import { z } from 'zod';
import { DeviceSchema, GrantSchema, InvitationSchema, SpaceSchema, WarnSchema } from './domain.ts';

// The HTTP and WebSocket shapes the Worker sends and the web client reads. Both import them from here.

const text = z.string().trim().min(1);

/** GET /config. Public, read before sign-in. */
export const ConfigViewSchema = z.object({
  clerkPublishableKey: z.string().min(1).nullable(),
  version: z.string(),
  channel: z.enum(['dev', 'nightly', 'stable']),
});

/** GET /api/v1/me */
export const MeViewSchema = z.object({
  actor: z.object({ kind: z.enum(['member', 'guest']), id: z.string().min(1), expires: z.number() }),
  spaces: z.array(SpaceSchema),
});

/** Something that reached a device. */
export const UseViewSchema = z.object({
  id: z.int(),
  at: z.iso.datetime(),
  /** `owner` is the owner of the device, `guest` a public link and `key` an API key. */
  who: z.enum(['owner', 'member', 'guest', 'key']),
  /** What the owner called them at that moment. */
  name: z.string().nullable(),
  /** The integration it came through. */
  app: z.string().nullable(),
  mode: z.enum(['vibrate', 'sound', 'shock']),
  /** The highest it went. */
  intensity: z.int().min(0).max(100),
  /** Null while someone is still holding it, and when a restart of the server hid its end. */
  durationMs: z.int().nonnegative().nullable(),
});
/** GET /api/v1/devices/:id/history, newest first. `next` goes in `before` to read on, and is null at the end. */
export const HistoryViewSchema = z.object({ uses: z.array(UseViewSchema), next: z.int().nullable() });

/** Every route that returns a device returns this. */
export const DeviceViewSchema = DeviceSchema.extend({
  grant: GrantSchema,
  owner: z.boolean(),
  ownerName: z.string().nullable(),
  /** False when no provider account is linked and output goes to the simulator. */
  linked: z.boolean(),
  /**
   * The hub is on the USB cable of a phone of its owner, and everything goes through that phone. Nothing goes through
   * the provider meanwhile, also while the phone is out of reach. Then `online` is false.
   */
  cable: z.boolean(),
  /** The number PiShock gave the shocker, to find it in a hub on a cable. Only its owner is told. */
  shocker: z.int().nullable(),
  /** The owner has paused everyone else. For them it also shows as `grant.paused`. */
  paused: z.boolean(),
  /** When that pause ends by itself. Null when it is not paused, or until the owner ends it. */
  pausedUntil: z.iso.datetime().nullable(),
  /** The owner says they are wearing it. While they are not, nobody can send anything, not even them. */
  worn: z.boolean(),
  /** The vibration the owner wants before the shocks of everyone else. For them it also counts in `grant.warn`. */
  warn: WarnSchema.nullable(),
  /** The owner chose to tell you when they put it on. Never for the owner. */
  told: z.boolean(),
  /** What they answered to that. Null while they have not. */
  takes: z.boolean().nullable(),
  online: z.boolean().nullable(),
  /** The last thing that reached it. Only its owner is told. */
  lastUse: UseViewSchema.nullable(),
});

/** GET /api/v1/devices/:id/members. `grant` is the real one on that device, or null when there is none. */
export const DeviceMemberViewSchema = z.object({
  userId: z.string().min(1),
  name: z.string().nullable(),
  kind: z.enum(['owner', 'member', 'webhook']),
  grant: GrantSchema.nullable(),
  /** The owner chose to tell them when they put the device on. */
  told: z.boolean(),
  /** What they answered to that. Null while they have not. */
  takes: z.boolean().nullable(),
  /** They take notifications somewhere. */
  reachable: z.boolean(),
});

/** PUT /api/v1/devices/:id/told, by the person the owner chose to tell. */
export const ToldAnswerSchema = z.object({ takes: z.boolean() });

/** An invitation that can still be used. Its id is the code people share, the link is `/g/<id>`, and the bearer token of a guest or a program is `cg_<id>`. */
export const InvitationViewSchema = z.object({
  id: z.string().min(1),
  kind: InvitationSchema.shape.kind,
  name: z.string().nullable(),
  grant: GrantSchema,
  devices: z.array(z.string()),
});
/** GET /api/v1/invitations/:id. Public: what a link opens, for someone who may have no account. */
export const InvitationPreviewSchema = z.object({
  kind: z.enum(['member', 'guest']),
  ownerName: z.string().nullable(),
  devices: z.array(z.string()).min(1),
  grant: GrantSchema,
  used: z.boolean(),
});
/** POST /api/v1/invitations/:id/accept */
export const InvitationAcceptedSchema = z.object({ deviceIds: z.array(z.string()) });

/** The provider account behind a connection. The shocker is chosen when a device is linked. */
export const AccountSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pishock'), username: text.max(256), apiKey: text.max(1024) }),
  z.strictObject({ kind: z.literal('openshock'), apiToken: text.max(1024) }),
]);
export const ConnectionInputSchema = z.strictObject({ label: text.max(128), account: AccountSchema });
export const ConnectionViewSchema = z.object({
  id: z.string().min(1),
  kind: DeviceSchema.shape.kind,
  label: z.string(),
  createdAt: z.iso.datetime(),
  deviceIds: z.array(z.string()),
});

/**
 * What a device points at in the provider.
 * PiShock: `shocker:<numeric id>` or `share:<code>`. OpenShock: the shocker UUID.
 */
export const RemoteIdSchema = z.union([z.uuid(), z.string().regex(/^(?:shocker:\d{1,10}|share:[A-Za-z0-9-]{1,128})$/)]);
export const DeviceLinkSchema = z.strictObject({ connectionId: z.string().min(1), remoteId: RemoteIdSchema });

/** GET /api/v1/spaces/:id/connections/:id/shockers. It doubles as the connection test. */
export const ShockerOptionSchema = z.object({
  remoteId: RemoteIdSchema,
  name: z.string(),
  shared: z.boolean(),
  /** Why it cannot be used now, in a stable code. Null when it can. */
  problem: z.enum(['paused', 'old_firmware']).nullable(),
});

/** Sent over the live socket. */
export const LiveMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('hold'),
    level: z.int().min(0).max(100),
    mode: z.enum(['vibrate', 'sound', 'shock']).default('vibrate'),
    /** As in a command. */
    warn: WarnSchema.optional(),
    /** Ends the output by itself after this long, counted from the shock when a warning goes first. Only the message that begins a hold sets it. */
    forMs: z.int().positive().optional(),
  }),
  z.strictObject({ type: z.literal('release') }),
  /** Someone has the control in view: keep the way to the device open. Sent again every 20 s, and has no answer. */
  z.strictObject({ type: z.literal('ready') }),
  /** A fresh token for the same person, sent before the current one expires. */
  z.strictObject({ type: z.literal('auth'), token: z.string().min(1).max(16_384) }),
]);

/** Pushed on every change, and the 200 body of POST /commands and POST /stop. */
export const StateFrameSchema = z.object({
  type: z.literal('state'),
  simulated: z.boolean(),
  mode: z.enum(['vibrate', 'sound', 'shock']).nullable(),
  requestedLevel: z.int().min(0).max(100),
  acknowledgedLevel: z.int().min(0).max(100),
  lastAckAt: z.int().nullable(),
  /** True when the provider refused or did not answer the last stop. */
  stopUnconfirmed: z.boolean(),
  /** Someone else is using it now. Only the owner can take over. */
  busy: z.boolean(),
  /** From the vibration that goes before a shock until the shock. The levels are 0 meanwhile. */
  warning: z.boolean(),
});
/** Error body of every route, and pushed on the socket. `detail` is safe to show and never holds credentials. */
export const ErrorBodySchema = z.object({ error: z.string(), detail: z.string().optional() });
export const ErrorFrameSchema = ErrorBodySchema.extend({ type: z.literal('error') });
export const LiveFrameSchema = z.discriminatedUnion('type', [
  StateFrameSchema,
  ErrorFrameSchema,
  /** What someone may do here has changed. Read the device again. */
  z.object({ type: z.literal('access') }),
]);

/** The one-shot of a per-device key. The key may also send it weaker or shorter. */
export const DeviceKeyShotSchema = z.strictObject({
  mode: z.enum(['vibrate', 'sound', 'shock']),
  intensity: z.int().min(1).max(100),
  durationMs: z.int().min(300).max(15_000),
  /** Modes the key may send besides `mode`, for a widget where they can be switched. */
  otherModes: z.array(z.enum(['vibrate', 'sound', 'shock'])).max(2).optional(),
  /** The vibration before its shocks. */
  warn: WarnSchema.optional(),
});
/** Where a browser takes pushes. Only the services browsers use, so that a key cannot make the server call anything else. */
export const PushEndpointSchema = z.url({ protocol: /^https$/, hostname: /(?:^|\.)(?:fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/ }).max(2048);
/** POST /api/v1/devices/:id/keys */
export const DeviceKeyInputSchema = z
  .strictObject({
    name: text.max(128),
    shot: DeviceKeyShotSchema.nullable().optional(),
    /** For the owner's notification: the key reads the device, pauses it and takes it off, and its phone is told of changes. */
    notice: z.strictObject({ push: PushEndpointSchema }).optional(),
    /** For the phone of the owner that has the hub on its cable, and which of its shockers this device is. */
    cable: z.strictObject({ shocker: z.int().nonnegative() }).optional(),
  })
  .refine((key) => [key.shot, key.notice, key.cable].filter(Boolean).length <= 1, 'A key is for one thing');
/** PUT /api/v1/push. What a browser gives for a subscription, and the language of its messages. */
export const PushSubscriptionSchema = z.strictObject({
  endpoint: PushEndpointSchema,
  keys: z.strictObject({
    /** An uncompressed point of P-256: 65 bytes. */
    p256dh: z.string().regex(/^B[\w-]{86}$/),
    /** 16 bytes. */
    auth: z.string().regex(/^[\w-]{22}$/),
  }),
  language: z.enum(['es', 'en']),
});
/** GET /api/v1/push-key */
export const PushKeyViewSchema = z.object({ publicKey: z.string().min(1) });
/** GET /api/v1/devices/:id/keys */
export const DeviceKeyViewSchema = z.object({
  id: z.string().min(1),
  deviceId: z.string().min(1),
  userId: z.string().min(1),
  name: z.string(),
  shot: DeviceKeyShotSchema.nullable(),
  /** Whether it is for the notification of a phone. */
  notice: z.boolean(),
  /** Whether it is for the phone that has the hub on its cable. */
  cable: z.boolean(),
  createdAt: z.iso.datetime(),
});
/** Returned once from POST /api/v1/devices/:id/keys. */
export const DeviceKeyCreatedSchema = DeviceKeyViewSchema.extend({
  secret: z.string().regex(/^ck_[A-Za-z0-9_-]{32,}$/),
});

/**
 * What goes down GET /api/v1/devices/:id/cable, a WebSocket that the phone with the hub opens with its key. The offline
 * panel says the same to the app it is in. `n` counts the orders and comes back in the answer. A pulse replaces the one before.
 */
export const CableOrderSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('pulse'),
    n: z.int(),
    mode: z.enum(['vibrate', 'sound', 'shock']),
    intensity: z.int().min(0).max(100),
    ms: z.int().min(16).max(1000),
    /** The clock of who sends it. The phone drops a pulse that took much longer to arrive than the quickest message. */
    at: z.int(),
  }),
  z.strictObject({ type: z.literal('stop'), n: z.int() }),
]);
/** The first message of the server on each socket, so that also the first pulse can be too late. It has no answer. */
export const CableClockSchema = z.strictObject({ type: z.literal('clock'), at: z.int() });
/** Whether the hub took the order. A pulse that a newer one replaced before it reached the hub counts as taken. */
export const CableAnswerSchema = z.strictObject({ n: z.int(), ok: z.boolean() });

const ModesSchema = z.array(z.enum(['vibrate', 'sound', 'shock']));
/** GET /api/v1/oauth/request, with the query of the authorization endpoint. What the consent screen shows. */
export const ConsentViewSchema = z.object({
  /** What the integration calls itself. Nobody checked it. */
  name: z.string().min(1),
  /** Where the answer goes: a host, the scheme of an app, or null for a program on the person's own machine. */
  returnsTo: z.string().min(1).nullable(),
  /** The modes it asks for. */
  modes: ModesSchema,
  /** Why it cannot be authorised, as an OAuth error code. Null when it can. */
  problem: z.string().nullable(),
  /** The address that tells the integration no, or what was wrong. */
  back: z.string().min(1),
});
/** POST /api/v1/oauth/request, with the same query: yes, on these devices and up to this. */
export const ConsentInputSchema = z.strictObject({ devices: InvitationSchema.shape.devices, grant: GrantSchema });
/** The address that gives the integration its code. */
export const ConsentAnswerSchema = z.object({ redirect: z.string().min(1) });
/** GET /api/v1/devices/:id/integrations. The owner sees all of them, anyone else their own. */
export const IntegrationViewSchema = ConsentViewSchema.pick({ name: true, returnsTo: true, modes: true }).extend({
  id: z.string().min(1),
  /** Whether the one who asks authorised it. */
  mine: z.boolean(),
  /** Who authorised it. It never does more than they may. */
  userName: z.string().nullable(),
  grant: GrantSchema,
});

export type ConsentView = z.infer<typeof ConsentViewSchema>;
export type ConsentInput = z.infer<typeof ConsentInputSchema>;
export type ConsentAnswer = z.infer<typeof ConsentAnswerSchema>;
export type IntegrationView = z.infer<typeof IntegrationViewSchema>;
export type ConfigView = z.infer<typeof ConfigViewSchema>;
export type MeView = z.infer<typeof MeViewSchema>;
export type UseView = z.infer<typeof UseViewSchema>;
export type HistoryView = z.infer<typeof HistoryViewSchema>;
export type DeviceView = z.infer<typeof DeviceViewSchema>;
export type DeviceMemberView = z.infer<typeof DeviceMemberViewSchema>;
export type InvitationView = z.infer<typeof InvitationViewSchema>;
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type ConnectionInput = z.infer<typeof ConnectionInputSchema>;
export type ConnectionView = z.infer<typeof ConnectionViewSchema>;
export type DeviceLink = z.infer<typeof DeviceLinkSchema>;
export type ShockerOption = z.infer<typeof ShockerOptionSchema>;
export type LiveMessage = z.infer<typeof LiveMessageSchema>;
export type StateFrame = z.infer<typeof StateFrameSchema>;
export type LiveFrame = z.infer<typeof LiveFrameSchema>;
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;
export type CableOrder = z.infer<typeof CableOrderSchema>;
export type CableClock = z.infer<typeof CableClockSchema>;
export type CableAnswer = z.infer<typeof CableAnswerSchema>;
export type DeviceKeyShot = z.infer<typeof DeviceKeyShotSchema>;
export type DeviceKeyInput = z.infer<typeof DeviceKeyInputSchema>;
export type DeviceKeyView = z.infer<typeof DeviceKeyViewSchema>;
export type DeviceKeyCreated = z.infer<typeof DeviceKeyCreatedSchema>;
