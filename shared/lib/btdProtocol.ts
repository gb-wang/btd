/**
 * The wire protocol version.
 *
 * It lives in its own module so a client that only needs the number does
 * not pull in the whole task schema (and its validation library) with it.
 */

/** Bumped whenever the wire shape or a lifecycle rule changes meaning. */
export const BTD_PROTOCOL_VERSION = 1;
