/**
 * Expected authorisation level for every tRPC procedure, derived from
 * `.claude/spec/data-and-api.md` §2 (P = public, G/U = guestOrUser, U = user,
 * A = admin). Procedures not listed in §2 are marked with `// not in spec:`.
 */
export type AuthLevel = 'public' | 'guestOrUser' | 'user' | 'admin';

export const EXPECTED_AUTH: Record<string, AuthLevel> = {
  // health
  'health.ping': 'public', // not in spec: liveness probe

  // auth
  'auth.config': 'public',
  'auth.requestOtp': 'public',
  'auth.verifyOtp': 'public',
  'auth.verifyFirebasePhone': 'public',
  'auth.session': 'public',
  'auth.logout': 'user',

  // me
  'me.get': 'user',
  'me.update': 'user',
  'me.setCreature': 'user',
  'me.setTaste': 'user',
  'me.setVisibility': 'user',
  'me.setHomeZone': 'user',
  'me.privacy': 'user',
  'me.joinTown': 'user',
  'me.completeOnboarding': 'user',
  'me.setMockVisible': 'user',
  'me.deleteAccount': 'user',
  'me.card': 'user',
  'me.monthRecap': 'user',
  'me.unlinkProvider': 'user',
  'me.whoami': 'public', // not in spec: signed-in identity check

  // towns
  'towns.nearest': 'public',
  'towns.get': 'public',

  // places
  'places.nearby': 'public',
  'places.forMap': 'public', // not in spec: map viewport query parallel to places.nearby
  'places.get': 'public',
  'places.picks': 'public',
  'places.dice': 'public',
  'places.search': 'public',
  'places.recentSearches': 'user',
  'places.addRecentSearch': 'user',
  'places.clearRecentSearch': 'user',
  'places.favorite': 'user',
  'places.report': 'user',
  'places.create': 'user',
  'places.edit': 'user',
  'places.confirmHours': 'user',
  'places.history': 'public',
  'places.revertEdit': 'user',
  'places.remove': 'user',
  'places.vote': 'user',
  'places.comments': 'public',
  'places.photos': 'public',
  'places.removePhoto': 'user',

  // presence
  'presence.update': 'user',
  'presence.snapshot': 'user',

  // intents
  'intents.mine': 'user',
  'intents.upsert': 'user',
  'intents.end': 'user',

  // people
  'people.ghost': 'user',

  // requests (message requests)
  'requests.send': 'user',
  'requests.inbox': 'user',
  'requests.accept': 'user',
  'requests.remove': 'user',

  // friends
  'friends.list': 'user',
  'friends.search': 'user',
  'friends.request': 'user',
  'friends.respond': 'user',
  'friends.suggestions': 'user',
  'friends.remove': 'user',
  'friends.myQr': 'user',
  'friends.addByQr': 'user',
  'friends.incoming': 'user', // not in spec: incoming friend requests list
  'friends.overview': 'user', // not in spec: combined friends screen data

  // conversations
  'conversations.list': 'guestOrUser',
  'conversations.get': 'guestOrUser', // not in spec: single conversation header for meal/DM chat
  'conversations.messages': 'guestOrUser',
  'conversations.send': 'guestOrUser',
  'conversations.markRead': 'guestOrUser',
  'conversations.mute': 'user',
  'conversations.badge': 'user', // not in spec: unread tab badge count for signed-in users
  'conversations.openDm': 'user', // not in spec: open or fetch a friend DM

  // meals
  'meals.create': 'user',
  'meals.addCandidate': 'user',
  'meals.addOption': 'guestOrUser',
  'meals.vote': 'guestOrUser',
  'meals.get': 'guestOrUser',
  'meals.listMine': 'user',
  'meals.joinable': 'user',
  'meals.invitesForMe': 'user',
  'meals.update': 'user',
  'meals.redeal': 'user',
  'meals.invite': 'user',
  'meals.createInviteLink': 'user',
  'meals.respondInvite': 'user',
  'meals.table': 'user',
  'meals.requestJoin': 'user',
  'meals.approveJoin': 'user',
  'meals.leave': 'guestOrUser',
  'meals.cancel': 'user',
  'meals.ackTableRules': 'user',
  'meals.deck': 'guestOrUser',
  'meals.swipe': 'guestOrUser',
  'meals.decideNow': 'user',
  'meals.markTaught': 'guestOrUser',
  'meals.setEta': 'guestOrUser',
  'meals.claimArrival': 'guestOrUser',

  // guest
  'guest.preview': 'public',
  'guest.join': 'public',
  'guest.session': 'public',

  // nav
  'nav.route': 'user',

  // stamps
  'stamps.current': 'user',
  'stamps.press': 'user',
  'stamps.skip': 'user',
  'stamps.switchPlace': 'user',
  'stamps.switchCandidates': 'user', // not in spec: nearby places for switchPlace
  'stamps.comment': 'user',
  'stamps.notifyWhenCounted': 'user',
  'stamps.passport': 'user',
  'stamps.history': 'user',
  'stamps.visit': 'user', // not in spec: single visit detail

  // bites
  'bites.summary': 'user',
  'bites.checkIn': 'user',
  'bites.ledger': 'user',

  // wardrobe
  'wardrobe.catalog': 'user',
  'wardrobe.buy': 'user',
  'wardrobe.equip': 'user',

  // rank
  'rank.places': 'public',
  'rank.friends': 'user',

  // precise
  'precise.start': 'user',
  'precise.stop': 'user',
  'precise.active': 'user',

  // safety
  'safety.goInvisible': 'user',
  'safety.contacts.list': 'user',
  'safety.contacts.add': 'user',
  'safety.contacts.update': 'user',
  'safety.contacts.remove': 'user',
  'safety.blocks.list': 'user',
  'safety.blocks.add': 'user',
  'safety.blocks.remove': 'user',
  'safety.reports.list': 'user',
  'safety.reports.create': 'user',

  // notifications
  'notifications.list': 'user',
  'notifications.markRead': 'user',
  'notifications.pushSubscribe': 'user',
  'notifications.pushUnsubscribe': 'user',
  'notifications.pushConfig': 'public', // not in spec: VAPID public key for web push registration

  // demo
  'demo.get': 'user',
  'demo.setLocation': 'user',
  'demo.setClockSpeed': 'user',

  // admin
  'admin.reports.queue': 'admin',
  'admin.reports.resolve': 'admin',
  'admin.users.list': 'admin', // not in spec: admin user search/list
  'admin.users.ban': 'admin',
  'admin.users.unban': 'admin',
  'admin.places.duplicates': 'admin', // not in spec: admin duplicate-place queue
  'admin.places.hide': 'admin',
  'admin.places.restore': 'admin',
  'admin.places.merge': 'admin',
  'admin.photos.hide': 'admin',
  'admin.photos.restore': 'admin',
  'admin.comments.hide': 'admin',
  'admin.comments.restore': 'admin',
  'admin.mock.status': 'admin',

  // events
  'events.stream': 'guestOrUser',
};
