export function lectureCacheKey(targetCode, course, section, lecture) {
  return `${targetCode}::${course || ''}||${section || ''}||${lecture || ''}`;
}
