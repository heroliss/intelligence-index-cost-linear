// Each axis is a separate experiment. No imputation across media tasks.
export const MEDIA_VERSION = '2.0';
export const MEDIA_TASKS = Object.freeze([
  ['image', 't2i', 'textToImage', '文生图', 'Text to image', '/image/leaderboard/text-to-image'],
  ['image', 'imgEdit', 'imageEditing', '图像编辑', 'Image editing', '/image/leaderboard/editing'],
  ['video', 't2v', 'textToVideo', '文生视频', 'Text to video', '/video/leaderboard/text-to-video'],
  ['video', 'i2v', 'imageToVideo', '图生视频', 'Image to video', '/video/leaderboard/image-to-video'],
  ['video', 'vidEdit', 'videoEditing', '视频编辑', 'Video editing', '/video/leaderboard/video-editing'],
  ['tts', 'tts', 'speech', '语音自然度', 'Speech quality', '/text-to-speech']
].map(([kind, id, field, zh, en, path]) => Object.freeze({kind, id, field, zh, en, path})));

export const mediaTasks = kind => MEDIA_TASKS.filter(task => task.kind === kind);
export const defaultTask = kind => MEDIA_TASKS.find(task => task.kind === kind)?.id;
export const mediaDivisor = kind => kind === 'video' ? 12 : 1000;

export function mediaPercentile({rank, last, count} = {}) {
  if (![rank, last, count].every(Number.isInteger) || rank < 1 || rank > last || last > count) return null;
  return count === 1 ? 50 : Number((100 * (1 - ((rank + last) / 2 - 1) / (count - 1))).toFixed(2));
}

export function projectMedia(row, task = defaultTask(row.mediaKind)) {
  const cost = row.mediaCosts?.[task];
  const score = row.mediaScores?.[task];
  if (!Number.isFinite(score) || !Number.isFinite(cost) || cost <= 0) return null;
  return {...row, cost, intelligenceIndex: score, mediaTask: task};
}
