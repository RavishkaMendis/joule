import { formatReplyText } from '../replyText';

describe('formatReplyText', () => {
  it('turns markdown bullets into bullets and strips emphasis markers', () => {
    expect(formatReplyText('**Protein** is fine:\n- eat eggs\n* add `whey`\n\n\n\n## Next\nrest')).toBe(
      'Protein is fine:\n• eat eggs\n• add whey\n\nNext\nrest'
    );
  });
  it('leaves plain text alone', () => {
    expect(formatReplyText('You averaged 142 g.')).toBe('You averaged 142 g.');
  });
});
