import { z } from 'zod';
import { DeviceSchema, GrantSchema, InvitationSchema, ModeSchema, SpaceSchema, WarnSchema, wayChoice, WaySchema } from './domain.ts';

// The HTTP and WebSocket shapes the Worker sends and the web client reads. Both import them from here.

const text = z.string().trim().min(1);

/** What the token of an API key begins with, and that of whoever opened a public link. The code of the invitation comes next. */
export const API_KEY_PREFIX = 'cc_sk_';
export const GUEST_PREFIX = 'cg_';
/** A page cannot set headers on a WebSocket, so it offers two subprotocols: this one, and the other with its token at the end. */
export const SOCKET_PROTOCOL = 'concurrent.v1';
export const BEARER_PROTOCOL = 'bearer.';
/** Close codes of a socket that mean something: the token ended, and the access did. Anything else is a dropped link. */
export const CLOSE_EXPIRED = 4401;
export const CLOSE_DENIED = 4403;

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
  /** The vibration this person wants before the shocks of everyone else, on each of their devices without one of its own. */
  warn: WarnSchema.nullable(),
});
/** PATCH /api/v1/me */
export const MeChangeSchema = z.strictObject({ warn: WarnSchema.nullable() });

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
  mode: ModeSchema,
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
  /** False when there is no way to a hub and output goes to the simulator. */
  linked: z.boolean(),
  /** Whether USB is one of its ways. Only for the offline panel of the app up to 0.1.0-nightly.20261228.37, which rejects a device without it. */
  cable: z.boolean().optional(),
  /**
   * The ways to its hub, USB first. `usb` is there while some phone or computer is set up for it, and online while one of
   * them has the hub ready. `wifi` is there while an account is linked, and its `online` is null when the provider cannot say.
   * With `hub` there is no account: the hub has this server as its own, and its shocker can be paired from here.
   */
  ways: z.array(z.object({ way: WaySchema, online: z.boolean().nullable(), hub: z.boolean().optional() })),
  /** The number of the shocker in its hub, from its PiShock account or else from its cable keys. Only its owner is told. */
  shocker: z.int().nullable(),
  /** The owner has paused everyone else. For them it also shows as `grant.paused`. */
  paused: z.boolean(),
  /** When that pause ends by itself. Null when it is not paused, or until the owner ends it. */
  pausedUntil: z.iso.datetime().nullable(),
  /** The owner says they are wearing it. While they are not, nobody can send anything, not even them. */
  worn: z.boolean(),
  /** The vibration the owner wants before the shocks of everyone else. For them it also counts in `grant.warn`. */
  warn: WarnSchema.nullable(),
  /**
   * Whether `warn` is of this device alone. If not, it is the general one of its owner. Only the owner is told: it is false for
   * the rest. A phone may still keep a device from before this was said.
   */
  ownWarn: z.boolean().default(false),
  /** The owner chose to tell you when they put it on. Never for the owner. */
  told: z.boolean(),
  /** What they answered to that. Null while they have not. */
  takes: z.boolean().nullable(),
  /** True when one of its ways is online, false when all are offline, and null when nobody can say. */
  online: z.boolean().nullable(),
  /** The last thing that reached it. Only its owner is told. */
  lastUse: UseViewSchema.nullable(),
});

/** GET /api/v1/spaces/:id/people, for its owner: everyone in the space, and what each may do on each device. */
export const PersonViewSchema = z.object({
  userId: z.string().min(1),
  name: z.string().nullable(),
  kind: z.enum(['owner', 'member', 'webhook']),
  /** They take notifications somewhere. */
  reachable: z.boolean(),
  /** The general permission: what a device without one of its own follows. Null while none was given. */
  grant: GrantSchema.nullable(),
  /** Only the devices that they have a permission for. */
  devices: z.array(
    z.object({
      deviceId: z.string().min(1),
      /** The one that counts there. With `own` it does not follow the general one. */
      grant: GrantSchema,
      own: z.boolean(),
      /** The owner chose to tell them when they put the device on. */
      told: z.boolean(),
      /** What they answered to that. Null while they have not. */
      takes: z.boolean().nullable(),
    }),
  ),
});
/**
 * PATCH /api/v1/devices/:id/grants/:userId. `own: false` makes it follow the general permission, also on a device that they
 * could not use yet. `paused` holds them back on this device alone, and changes nothing else.
 */
export const GrantChangeSchema = z.strictObject({ own: z.literal(false).optional(), paused: z.boolean().optional() }).refine((change) => Object.keys(change).length > 0);

/** PUT /api/v1/spaces/:id/invitations/:id. Without `own`, no device has another one. */
export const InvitationChangeSchema = z.strictObject({ grant: GrantSchema, own: z.record(z.string(), GrantSchema).optional() });
/**
 * PATCH /api/v1/people/:userId, on all the devices of whoever asks, PATCH /api/v1/spaces/:id/invitations/:id, on all of its
 * devices, and PATCH /api/v1/devices/:id/integrations/:id/grant. It holds back or lets on again, and changes nothing else, so
 * whoever has an old permission on screen does not write it back.
 */
export const PauseSchema = z.strictObject({ paused: z.boolean() });
/** PATCH /api/v1/spaces/:id/worn, for its owner, who puts several devices on or takes them off at once. It answers with those devices. */
export const WornChangeSchema = z
  .strictObject({ on: z.array(z.string().min(1)).max(50).default([]), off: z.array(z.string().min(1)).max(50).default([]) })
  .refine(({ on, off }) => on.length + off.length > 0 && !on.some((device) => off.includes(device)));

/** PUT /api/v1/devices/:id/told, by the person the owner chose to tell. */
export const ToldAnswerSchema = z.object({ takes: z.boolean() });

/**
 * An invitation that can still be used. Its code is what people share: the link is `/g/<code>`, the bearer token of a guest is
 * `cg_<code>` and that of a program `cc_sk_<code>`. The id only names it, and opens nothing.
 */
export const InvitationViewSchema = z.object({
  id: z.string().min(1),
  /** Null when the server cannot read it any more. It still works, and can be taken back. */
  code: z.string().min(1).nullable(),
  kind: InvitationSchema.shape.kind,
  name: z.string().nullable(),
  grant: GrantSchema,
  devices: z.array(z.string()),
  own: z.record(z.string(), GrantSchema).default({}),
});
/** GET /api/v1/invitations/:code. Public: what a link opens, for someone who may have no account. */
export const InvitationPreviewSchema = z.object({
  kind: z.enum(['member', 'guest']),
  ownerName: z.string().nullable(),
  devices: z.array(z.string()).min(1),
  grant: GrantSchema,
  /** The names of the devices with a permission of their own. */
  own: z.array(z.object({ device: z.string(), grant: GrantSchema })).default([]),
  used: z.boolean(),
});
/** POST /api/v1/invitations/:code/accept */
export const InvitationAcceptedSchema = z.object({ deviceIds: z.array(z.string()) });

/** A public name: not an address, and not a name of an inside network. For what the server reads because somebody typed where. */
export const PUBLIC_NAME = /^(?!.*\.(?:localhost|local|internal|intranet|lan|home|corp|test|invalid|onion|arpa)$)(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]*$/;
/** The address of somebody's own OpenShock server, `https://<public name>`, as its origin. */
export const OpenShockServerSchema = z.url({ protocol: /^https$/, hostname: PUBLIC_NAME }).max(2048).transform((url) => new URL(url).origin);

/** The provider account behind a connection. The shocker is chosen when a device is linked. */
export const AccountSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('pishock'), username: text.max(256), apiKey: text.max(1024) }),
  /** Without a `server` it is the one of OpenShock. */
  z.strictObject({ kind: z.literal('openshock'), apiToken: text.max(1024), server: OpenShockServerSchema.optional() }),
]);
export const ConnectionInputSchema = z.strictObject({ label: text.max(128), account: AccountSchema });
export const ConnectionViewSchema = z.object({
  id: z.string().min(1),
  kind: DeviceSchema.shape.kind,
  label: z.string(),
  /** The address of an OpenShock server of their own. Null for the usual ones. */
  server: z.string().nullable().default(null),
  /** A hub with OpenShock that has this server as its own: there is no account behind it. */
  hub: z.boolean().default(false),
  createdAt: z.iso.datetime(),
  deviceIds: z.array(z.string()),
});

/** What the token of a hub begins with. It opens only the addresses that a hub calls, and nothing of the API. */
export const HUB_PREFIX = 'ch_';
/** PUT /api/v1/spaces/:id/hubs/:id. With the same id again the hub gets another token, and the ones before end when it comes with it. */
export const HubInputSchema = z.strictObject({ name: text.max(128) });
/** The answer to it, once. The hub is told the token and the name of this server over its cable. */
export const HubCreatedSchema = ConnectionViewSchema.extend({ secret: z.string().regex(/^ch_[\w-]{32,}$/) });
/**
 * GET /api/v1/spaces/:id/hubs/:id. Whether it is connected now, and the version of its firmware when it last was. `pending` is one
 * that got a token and has not come with it yet.
 */
export const HubViewSchema = z.object({ online: z.boolean(), firmware: z.string().nullable(), pending: z.boolean() });

/** The kinds of shocker, as OpenShock names them over the cable. */
export const ShockerModelSchema = z.enum(['caixianlin', 'petrainer', 'petrainer998dr', 'wellturnt330', 'd80']);
export const HIGHEST_RADIO = 65_535;
/** How a shocker is called by radio: the number that it learnt when it was paired, and its kind. */
export const RadioSchema = z.strictObject({ shocker: z.int().min(0).max(HIGHEST_RADIO), model: ShockerModelSchema });
/** The kinds that a hub also takes from its server. */
export const HUB_MODELS = ['caixianlin', 'petrainer', 'petrainer998dr', 'wellturnt330'] as const satisfies readonly z.infer<typeof ShockerModelSchema>[];
const RADIO_ID = new RegExp(`^radio:(${HUB_MODELS.join('|')}):(\\d{1,5})$`);
/** What a device points at in a hub that has this server as its own. */
export const radioId = ({ shocker, model }: z.infer<typeof RadioSchema>) => `radio:${model}:${shocker}`;
/** How the shocker with this id is called by radio. Null for the id of a provider. */
export function radioFrom(remoteId: string): z.infer<typeof RadioSchema> | null {
  const [, model, shocker] = RADIO_ID.exec(remoteId) ?? [];
  return RadioSchema.safeParse({ model, shocker: Number(shocker) }).data ?? null;
}
/**
 * What a device points at in the provider. PiShock: `shocker:<numeric id>` or `share:<code>`. OpenShock: the shocker UUID.
 * In a hub of this server: `radio:<model>:<number>`.
 */
export const RemoteIdSchema = z.union([z.uuid(), z.string().regex(/^(?:shocker:\d{1,10}|share:[A-Za-z0-9-]{1,128})$/), z.string().refine((id) => radioFrom(id) !== null)]);
export const DeviceLinkSchema = z.strictObject({ connectionId: z.string().min(1), remoteId: RemoteIdSchema });

/** GET /api/v1/spaces/:id/connections/:id/shockers. It doubles as the connection test. */
export const ShockerOptionSchema = z.object({
  remoteId: RemoteIdSchema,
  name: z.string(),
  shared: z.boolean(),
  /** Its number by radio, which is how a hub on USB names it. Null when the provider does not say. */
  number: z.int().min(0).nullable().default(null),
  /** Why it cannot be used now, in a stable code. Null when it can. */
  problem: z.enum(['paused', 'old_firmware']).nullable(),
});

/** Sent over the live socket. */
export const LiveMessageSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('hold'),
    level: z.int().min(0).max(100),
    mode: ModeSchema.default('vibrate'),
    /** As in a command. */
    warn: WarnSchema.optional(),
    /** Ends the output by itself after this long, counted from the shock when a warning goes first. Only the message that begins a hold sets it. */
    forMs: z.int().positive().optional(),
    ...wayChoice,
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
  mode: ModeSchema.nullable(),
  requestedLevel: z.int().min(0).max(100),
  acknowledgedLevel: z.int().min(0).max(100),
  lastAckAt: z.int().nullable(),
  /** True when the provider refused or did not answer the last stop. */
  stopUnconfirmed: z.boolean(),
  /** Someone else is using it now. Only the owner can take over. */
  busy: z.boolean(),
  /** From the vibration that goes before a shock until the shock. The levels are 0 meanwhile. */
  warning: z.boolean(),
  /** The way of the last pulse of what is playing. Null while nothing is, and in the simulator. */
  way: WaySchema.nullable(),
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
  mode: ModeSchema,
  intensity: z.int().min(1).max(100),
  durationMs: z.int().min(300).max(15_000),
  /** Modes the key may send besides `mode`, for a widget where they can be switched. */
  otherModes: z.array(ModeSchema).max(2).optional(),
  /** The vibration before its shocks. */
  warn: WarnSchema.optional(),
});
/** Where a browser takes pushes. Only the services browsers use, so that a key cannot make the server call anything else. */
export const PushEndpointSchema = z.url({ protocol: /^https$/, hostname: /(?:^|\.)(?:fcm\.googleapis\.com|push\.services\.mozilla\.com|notify\.windows\.com|push\.apple\.com)$/ }).max(2048);
/** POST /api/v1/devices/:id/keys */
export const DeviceKeyInputSchema = z
  .strictObject({
    /** Chosen by whoever asks, who can then revoke it also when the answer with the secret never came. */
    id: z.uuid().optional(),
    name: text.max(128),
    shot: DeviceKeyShotSchema.nullable().optional(),
    /** It is for a widget of the Android app, which reads the device with it all day. One that stops doing it is taken back. */
    widget: z.boolean().optional(),
    /** For the owner's notification: the key reads the device, pauses it and takes it off, and its phone is told of changes. */
    notice: z.strictObject({ push: PushEndpointSchema }).optional(),
    /**
     * For a phone or a computer of the owner that can have the hub on its cable, and the number of the shocker there: the
     * one PiShock gave it or, in a hub with OpenShock, how it is called by radio. A device may have several such keys.
     */
    cable: z.union([RadioSchema, z.strictObject({ shocker: z.int().nonnegative() })]).optional(),
  })
  .refine((key) => [key.shot || key.widget, key.notice, key.cable].filter(Boolean).length <= 1, 'A key is for one thing');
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
  /** Whether it is for a widget of the Android app. */
  widget: z.boolean(),
  /** Whether it is for the notification of a phone. */
  notice: z.boolean(),
  /** Whether it is for a phone or a computer that can have the hub on its cable. */
  cable: z.boolean(),
  createdAt: z.iso.datetime(),
});
/** Returned once from POST /api/v1/devices/:id/keys. */
export const DeviceKeyCreatedSchema = DeviceKeyViewSchema.extend({
  secret: z.string().regex(/^ck_[A-Za-z0-9_-]{32,}$/),
});

/**
 * GET /api/v1/devices/:id/radio, for its owner. How the shocker is called by radio, which a hub with OpenShock has to be
 * told with each order over the cable: from its OpenShock account, or else from its cable keys. Null when neither says it.
 */
export const RadioViewSchema = z.object({ radio: RadioSchema.nullable() });

/**
 * What goes down GET /api/v1/devices/:id/cable, a WebSocket that the phone or computer with the hub opens with its key. The offline
 * panel says the same to the app it is in. `n` counts the orders and comes back in the answer. A pulse replaces the one before.
 */
export const CableOrderSchema = z.discriminatedUnion('type', [
  z.strictObject({
    type: z.literal('pulse'),
    n: z.int(),
    mode: ModeSchema,
    intensity: z.int().min(0).max(100),
    ms: z.int().min(16).max(1000),
    /** The clock of who sends it. The phone drops a pulse that took much longer to arrive than the quickest message. */
    at: z.int(),
  }),
  z.strictObject({ type: z.literal('stop'), n: z.int() }),
]);
/** The first message of the server on each socket, so that also the first pulse can be too late. It has no answer. */
export const CableClockSchema = z.strictObject({ type: z.literal('clock'), at: z.int() });
/** From a phone or a computer whose socket took long to open: the first message may be as old as that. It is answered with a new `clock`. */
export const CableClockQuestionSchema = z.strictObject({ type: z.literal('clock') });
/** How the shocker is called from now on. Only for a hub with OpenShock, when its socket opens and on every change. It has no answer. */
export const CableRadioSchema = RadioSchema.extend({ type: z.literal('radio') });
/**
 * Whether the hub took the order. A pulse that a newer one replaced before it reached the hub counts as taken. `why` is `late` for
 * a pulse that the network held back, or whose age nobody knows, and that never went to the hub. A no without it is a refusal,
 * which is also all that older apps say.
 */
export const CableAnswerSchema = z.discriminatedUnion('ok', [
  z.strictObject({ n: z.int(), ok: z.literal(true) }),
  z.strictObject({ n: z.int(), ok: z.literal(false), why: z.literal('late').optional() }),
]);
/** The `detail` of a failure when that answer was no. */
export const NOT_TAKEN = 'The hub did not take the order';

/** GET /api/v1/oauth/request, with the query of the authorization endpoint. What the consent screen shows. */
export const ConsentViewSchema = z.object({
  /** What the integration calls itself. Nobody checked it. */
  name: z.string().min(1),
  /** Where the answer goes: a host, the scheme of an app, or null for a program on the person's own machine. */
  returnsTo: z.string().min(1).nullable(),
  /** The modes it asks for. */
  modes: z.array(ModeSchema),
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
  /** Whether it asked for the MCP server, as an assistant does. */
  mcp: z.boolean(),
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
export type MeChange = z.infer<typeof MeChangeSchema>;
export type UseView = z.infer<typeof UseViewSchema>;
export type HistoryView = z.infer<typeof HistoryViewSchema>;
export type DeviceView = z.infer<typeof DeviceViewSchema>;
export type InvitationChange = z.infer<typeof InvitationChangeSchema>;
export type WornChange = z.input<typeof WornChangeSchema>;
export type GrantChange = z.infer<typeof GrantChangeSchema>;
export type PersonView = z.infer<typeof PersonViewSchema>;
export type InvitationView = z.infer<typeof InvitationViewSchema>;
export type InvitationPreview = z.infer<typeof InvitationPreviewSchema>;
export type Account = z.infer<typeof AccountSchema>;
export type ConnectionInput = z.infer<typeof ConnectionInputSchema>;
export type ConnectionView = z.infer<typeof ConnectionViewSchema>;
export type HubInput = z.infer<typeof HubInputSchema>;
export type HubCreated = z.infer<typeof HubCreatedSchema>;
export type HubView = z.infer<typeof HubViewSchema>;
export type DeviceLink = z.infer<typeof DeviceLinkSchema>;
export type ShockerOption = z.infer<typeof ShockerOptionSchema>;
export type LiveMessage = z.infer<typeof LiveMessageSchema>;
export type StateFrame = z.infer<typeof StateFrameSchema>;
export type LiveFrame = z.infer<typeof LiveFrameSchema>;
export type PushSubscriptionInput = z.infer<typeof PushSubscriptionSchema>;
export type ShockerModel = z.infer<typeof ShockerModelSchema>;
export type RadioView = z.infer<typeof RadioViewSchema>;
export type CableOrder = z.infer<typeof CableOrderSchema>;
export type CableClock = z.infer<typeof CableClockSchema>;
export type CableClockQuestion = z.infer<typeof CableClockQuestionSchema>;
export type CableRadio = z.infer<typeof CableRadioSchema>;
export type Radio = z.infer<typeof RadioSchema>;
export type CableAnswer = z.infer<typeof CableAnswerSchema>;
export type DeviceKeyShot = z.infer<typeof DeviceKeyShotSchema>;
export type DeviceKeyInput = z.infer<typeof DeviceKeyInputSchema>;
export type DeviceKeyView = z.infer<typeof DeviceKeyViewSchema>;
export type DeviceKeyCreated = z.infer<typeof DeviceKeyCreatedSchema>;
