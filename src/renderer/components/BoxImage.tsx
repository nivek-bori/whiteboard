import { useEffect, useState } from 'react';
import type { Box } from '../../shared/board';
import { currentAddress, onImageReplaced, settleImage } from '../editor/image-files';

export function BoxImage({ box }: { box: Box }) {
  const { id, w, h } = box.image!;
  const [src, setSrc] = useState(() => currentAddress(id));
  const [missing, setMissing] = useState(false);
  useEffect(() => {
    setMissing(false);
    setSrc(currentAddress(id));
  }, [box, id]);
  useEffect(() => onImageReplaced(id, address => {
    const next = new Image();
    next.src = address;
    next.decode().then(() => {
      setSrc(address);
      setMissing(false);
    }, () => {});
  }), [id]);
  const style = { aspectRatio: `${w} / ${h}` };
  if (missing) return <div className="wb-image-missing" style={style}>Image unavailable: {box.text}</div>;
  return <img className="wb-image" src={src} alt={box.text} draggable={false} style={style}
    onLoad={() => { void settleImage(id); }} onError={() => setMissing(true)} />;
}
