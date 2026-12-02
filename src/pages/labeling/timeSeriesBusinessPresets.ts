const stationDayLabels = [
  ['normal', '正常'],
  ['idle_zero', '停运或零能耗'],
  ['partial_zero', '部分时段停运'],
  ['low_load', '低负荷'],
  ['high_load', '高负荷'],
  ['spike', '异常尖峰'],
  ['dip', '异常跌落'],
  ['missing', '数据缺失'],
  ['meter_fault', '疑似计量故障'],
  ['shift_change', '班次切换'],
  ['holiday', '节假日模式'],
] as const;

const choices = stationDayLabels.map(([id, name]) =>
  `<Choice value="${name}" alias="${id}"/>`).join('');
const events = stationDayLabels.map(([id, name]) =>
  `<Label value="${name}" alias="${id}"/>`).join('');

export const timeSeriesBusinessPresets = [
  {
    id: 'station-day-energy',
    name: '站点日能耗异常标注',
    instructions: '以站点的一天为一个样本，查看 24 个小时能耗值和日值，选择整日主标签；尖峰、跌落等可标注时间点或区间，并写明依据。零值、尖峰和节假日均需结合业务背景判断，不能仅凭单日曲线推断；具体阈值由项目负责人确认。',
    config: `<View>
      <Header value="站点日能耗 · 24 小时曲线"/>
      <TimeSeries name="series_view" value="$series" valueType="json" timeColumn="time" timeFormat="%Q" timeDisplayFormat="%H:%M" overviewWidth="100%">
        <Channel column="value" legend="小时能耗" units="kWh"/>
      </TimeSeries>
      <Header value="整日主标签"/>
      <Choices name="classification" toName="series_view" choice="single-radio" required="true">${choices}</Choices>
      <Header value="异常时间点或区间（可选）"/>
      <TimeSeriesLabels name="events" toName="series_view">${events}</TimeSeriesLabels>
      <TextArea name="notes" toName="series_view" rows="3"/>
    </View>`,
  },
] as const;
