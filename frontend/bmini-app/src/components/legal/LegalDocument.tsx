import { ScrollView, Text, View } from '@tarojs/components'
import type { LegalDocument as LegalDocumentData } from '../../utils/legal'
import { LEGAL_EFFECTIVE_DATE, LEGAL_OPERATOR, LEGAL_UPDATED_DATE } from '../../utils/legal'
import './LegalDocument.scss'

/** 协议 / 隐私政策全文页（《用户服务协议》《隐私政策》共用同一版式，内容来自 utils/legal.ts） */
export default function LegalDocument({ doc }: { doc: LegalDocumentData }) {
  return (
    <ScrollView scrollY className='legal-page'>
      <Text className='legal-page__title'>{doc.title}</Text>
      <Text className='legal-page__meta'>
        运营主体：{LEGAL_OPERATOR} ｜ 生效日期：{LEGAL_EFFECTIVE_DATE} ｜ 更新日期：{LEGAL_UPDATED_DATE}
      </Text>

      {doc.intro.map((paragraph) => (
        <Text className='legal-page__paragraph' key={paragraph}>
          {paragraph}
        </Text>
      ))}

      {doc.sections.map((section, index) => (
        <View className='legal-page__section' key={section.heading}>
          <Text className='legal-page__heading'>
            {index + 1}. {section.heading}
          </Text>
          {section.paragraphs.map((paragraph) => (
            <Text className='legal-page__paragraph' key={paragraph}>
              {paragraph}
            </Text>
          ))}
        </View>
      ))}
    </ScrollView>
  )
}
