-- Vidéos marketing du module « Réseaux » (api/src/social/video) : rendus de
-- diaporamas (photos du catalogue, textes, musique facultative) par ffmpeg
-- dans le pod de l'API, un à la fois. Le MP4 et sa vignette JPEG sont dans
-- MinIO (URL publiques MEDIA_PUBLIC_URL/video-<id>.mp4|.jpg). Table lue et
-- écrite uniquement par VideoService / SocialService : jamais exposée par
-- /v1/collections.
CREATE TABLE social_videos (
  id               text        PRIMARY KEY,
  post_id          text        REFERENCES social_posts (id) ON DELETE SET NULL,
  status           text        NOT NULL DEFAULT 'queued',        -- queued | rendering | done | failed
  progress         integer     NOT NULL DEFAULT 0,               -- 0 à 100
  engine           text        NOT NULL DEFAULT 'slideshow',     -- moteurs payants plus tard
  format           text        NOT NULL,                         -- vertical | square | landscape
  language         text        NOT NULL DEFAULT 'fr',            -- fr | ar
  template         text        NOT NULL DEFAULT 'libre',         -- depart | destination | omra | libre
  params           jsonb       NOT NULL DEFAULT '{}'::jsonb,     -- images, textes, durée par image, musique
  video_url        text,
  thumbnail_url    text,
  duration         real,                                         -- secondes
  width            integer,
  height           integer,
  size_bytes       integer,
  error            text,
  created_by       text,
  created_by_name  text,
  created_at       timestamptz NOT NULL DEFAULT now(),
  started_at       timestamptz,
  finished_at      timestamptz,
  updated_at       timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX social_videos_post_idx ON social_videos (post_id, created_at DESC);
CREATE INDEX social_videos_created_idx ON social_videos (created_at DESC);
CREATE INDEX social_videos_status_idx ON social_videos (status) WHERE status IN ('queued', 'rendering');
CREATE INDEX social_videos_url_idx ON social_videos (video_url);
