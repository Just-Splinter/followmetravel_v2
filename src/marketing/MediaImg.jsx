import { useState } from "react";
import { markVariantMissing, mediaSrcSet, mediaVariant } from "../services/mediaVariants";

/**
 * <img> d'une image du stockage : copies WebP redimensionnées (srcset/sizes)
 * quand l'API les a générées, sinon — ou si elles manquent (404) — l'original.
 * Les autres images (chemins locaux, liens externes) sont affichées telles quelles.
 */
export default function MediaImg({ src, sizes = "100vw", alt = "", ...rest }) {
  const [failed, setFailed] = useState(null);
  const srcSet = failed === src ? null : mediaSrcSet(src);
  if (!srcSet) return <img src={src} alt={alt} {...rest} />;
  return (
    <img
      src={mediaVariant(src, 640)}
      srcSet={srcSet}
      sizes={sizes}
      alt={alt}
      onError={() => {
        markVariantMissing(src);
        setFailed(src);
      }}
      {...rest}
    />
  );
}
