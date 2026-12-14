export const publicTrackingEvents = ["page_view", "view_content", "initiate_checkout"] as const;
export type PublicTrackingEvent = typeof publicTrackingEvents[number];

export function isPublicTrackingEvent(value: unknown): value is PublicTrackingEvent {
  return typeof value === "string" && (publicTrackingEvents as readonly string[]).includes(value);
}

// Keep object fields out of the Insights request: Meta returns delivery status
// and budget through object endpoints, not reliably through Insights.
export const metaInsightsFields = "date_start,account_id,account_name,campaign_id,campaign_name,adset_id,adset_name,ad_id,ad_name,spend,reach,frequency,impressions,clicks,inline_link_clicks,actions,video_play_actions,video_thruplay_watched_actions,video_p25_watched_actions,video_p50_watched_actions,video_p75_watched_actions,video_p95_watched_actions,video_p100_watched_actions";
